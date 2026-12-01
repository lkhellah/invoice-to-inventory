/**
 * Runs the agent on the eval invoices and scores it against the expected
 * outcomes in evals/dataset.ts (easy) and evals/dataset-hard.ts (hard).
 * The two sets are always reported separately.
 *
 *   npm run evals                      both sets, live Square sandbox catalog
 *   npm run evals -- --set=hard        one set
 *   npm run evals -- --trials=3        repeat each invoice, to see flaky failures
 *   npm run evals -- --catalog=seed    in-memory seed catalog (no Square needed)
 *   npm run evals -- --only=16         one invoice
 *
 * Each set uses a fresh SQLite file under data/, so traces can be inspected
 * afterwards. Reports are printed and written to evals/results/.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import type { InvoiceSpec } from "../evals/dataset";
import { EVAL_SETS, invoiceFilename, MEDIA_TYPES, type EvalSet } from "../evals/sets";
import { CAFE_CATALOG } from "../seed/catalog";
import { anthropicModelClient, MODEL, runAgent, type ModelClient } from "../src/agent/loop";
import { Store } from "../src/db/store";
import { pct, scoreInvoice, type InvoiceScore } from "../src/evals/score";
import { MemoryCatalog, SquareCatalog } from "../src/square/catalog";
import { createSandboxClient, resolveLocation } from "../src/square/client";
import type { CatalogPort } from "../src/types";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const catalogMode = arg("catalog") === "seed" ? "seed" : "square";
const only = arg("only");
const trials = Number(arg("trials") ?? 1);
const concurrency = Number(arg("concurrency") ?? 3);
const setArg = arg("set") ?? "all";
const sets = (Object.keys(EVAL_SETS) as EvalSet[]).filter((set) => setArg === "all" || setArg === set);

interface Trial {
  spec: InvoiceSpec;
  trial: number;
  invoiceId: number;
  score: InvoiceScore;
  status: string;
  steps: number;
  latencyMs: number;
  costUsd: number;
  error?: string;
}

async function runSet(set: EvalSet, catalog: CatalogPort, model: ModelClient, variationCount: number) {
  const specs = EVAL_SETS[set].invoices.filter((spec) => !only || spec.id.startsWith(only));
  if (specs.length === 0) return;

  const dbFile = path.resolve(`data/evals-${catalogMode}-${set}.db`);
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(dbFile + suffix, { force: true });
  const store = new Store(dbFile);

  console.log(`\n== ${EVAL_SETS[set].title} ==`);
  console.log(`${specs.length} invoice(s) x ${trials} trial(s) on ${MODEL}, catalog=${catalogMode} (${variationCount} variations)\n`);

  const results: Trial[] = [];
  const queue = specs.flatMap((spec) => Array.from({ length: trials }, (_, i) => ({ spec, trial: i + 1 })));
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { spec, trial } = job;
        const filename = invoiceFilename(spec);
        const data = fs.readFileSync(path.resolve("evals/invoices", filename));
        const mediaType = MEDIA_TYPES[spec.format];
        const invoiceId = store.createInvoice({ filename, mediaType });
        const result = await runAgent({ invoiceId, file: { data, mediaType }, store, catalog, model });
        const score = scoreInvoice(spec.expected, {
          adjustments: store.listAdjustments(invoiceId).map((a) => ({ sku: a.sku, quantity: a.quantity })),
          flags: store.listFlags(invoiceId).map((f) => ({ lineText: f.line_text, category: f.category })),
        });
        results.push({ spec, trial, invoiceId, score, status: result.status, steps: result.steps, latencyMs: result.latencyMs, costUsd: result.costUsd, error: result.error });
        const tag = trials > 1 ? ` t${trial}` : "";
        console.log(`  ${(spec.id + tag).padEnd(28)} ${result.status.padEnd(10)} ${(result.latencyMs / 1000).toFixed(1).padStart(5)}s  $${result.costUsd.toFixed(4)}  ${score.misses.length ? "MISS: " + score.misses.join("; ") : "ok"}`);
        if (result.error) console.log(`    error: ${result.error}`);
      }
    }),
  );
  results.sort((a, b) => a.spec.id.localeCompare(b.spec.id) || a.trial - b.trial);

  // ---- report ----
  const sum = (rows: Trial[], f: (r: Trial) => number) => rows.reduce((n, r) => n + f(r), 0);
  const all = results;
  const summary = [
    "| Metric | Result |",
    "|---|---|",
    `| Line-item match accuracy | ${pct(sum(all, (r) => r.score.correctMatches), sum(all, (r) => r.score.expectedMatches))} |`,
    `| Quantity accuracy (of all matchable lines) | ${pct(sum(all, (r) => r.score.correctQuantities), sum(all, (r) => r.score.expectedMatches))} |`,
    `| Unmatched lines correctly flagged | ${pct(sum(all, (r) => r.score.correctFlags), sum(all, (r) => r.score.expectedFlags))} |`,
    `| Flag category correct | ${pct(sum(all, (r) => r.score.correctCategories), sum(all, (r) => r.score.expectedFlags))} |`,
    `| Wrong proposals (silent guesses) | ${sum(all, (r) => r.score.wrongProposals.length)} |`,
    `| Runs fully correct | ${pct(all.filter((r) => r.score.misses.length === 0).length, all.length)} |`,
    `| Runs completed without error | ${pct(all.filter((r) => r.status === "completed").length, all.length)} |`,
    `| Avg latency per invoice | ${(sum(all, (r) => r.latencyMs) / all.length / 1000).toFixed(1)}s |`,
    `| Avg cost per invoice | $${(sum(all, (r) => r.costUsd) / all.length).toFixed(4)} |`,
    `| Avg model calls per invoice | ${(sum(all, (r) => r.steps) / all.length).toFixed(1)} |`,
  ].join("\n");

  const perInvoice = [
    `| Invoice | Tests | Matched | Quantity | Flagged | Wrong proposals | Fully correct | Avg latency | Avg cost |`,
    "|---|---|---|---|---|---|---|---|---|",
    ...specs.map((spec) => {
      const rows = all.filter((r) => r.spec.id === spec.id);
      const m = sum(rows, (r) => r.score.expectedMatches);
      const f = sum(rows, (r) => r.score.expectedFlags);
      return `| ${spec.id} | ${spec.tests} | ${sum(rows, (r) => r.score.correctMatches)}/${m} | ${sum(rows, (r) => r.score.correctQuantities)}/${m} | ${sum(rows, (r) => r.score.correctFlags)}/${f} | ${sum(rows, (r) => r.score.wrongProposals.length)} | ${rows.filter((r) => r.score.misses.length === 0).length}/${rows.length} runs | ${(sum(rows, (r) => r.latencyMs) / rows.length / 1000).toFixed(1)}s | $${(sum(rows, (r) => r.costUsd) / rows.length).toFixed(4)} |`;
    }),
  ].join("\n");

  const failed = all.filter((r) => r.score.misses.length > 0 || r.status !== "completed");
  const failures = failed.length
    ? ["Failures:", "", ...failed.map((r) => `- **${r.spec.id}**${trials > 1 ? ` (trial ${r.trial})` : ""}: ${[...r.score.misses, ...(r.status !== "completed" ? [`run ${r.status}${r.error ? `: ${r.error}` : ""}`] : [])].join("; ")}`)].join("\n")
    : "No failures.";

  const header = `**${EVAL_SETS[set].title}.** Model \`${MODEL}\`, catalog: ${catalogMode === "seed" ? "seed (in-memory)" : "live Square sandbox"} (${variationCount} variations), ${specs.length} invoices x ${trials} trial(s), ${new Date().toISOString().slice(0, 10)}.`;
  const report = `${header}\n\n${summary}\n\n${perInvoice}\n\n${failures}\n`;
  console.log(`\n${report}`);

  if (!only) {
    fs.mkdirSync("evals/results", { recursive: true });
    const base = `evals/results/${catalogMode}-${set}`;
    fs.writeFileSync(`${base}.md`, report);
    fs.writeFileSync(
      `${base}.json`,
      JSON.stringify(all.map((r) => ({ id: r.spec.id, trial: r.trial, invoiceId: r.invoiceId, status: r.status, steps: r.steps, latencyMs: r.latencyMs, costUsd: r.costUsd, error: r.error, ...r.score })), null, 2),
    );
    console.log(`Saved ${base}.md and .json. Traces are in ${path.relative(process.cwd(), dbFile)}.`);
  }
}

async function main() {
  let catalog: CatalogPort;
  if (catalogMode === "seed") {
    catalog = new MemoryCatalog(CAFE_CATALOG);
  } else {
    const client = createSandboxClient();
    catalog = new SquareCatalog(client, (await resolveLocation(client)).id, 30 * 60_000);
  }
  const variationCount = (await catalog.listVariations()).length;
  const model = anthropicModelClient();
  for (const set of sets) await runSet(set, catalog, model, variationCount);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
