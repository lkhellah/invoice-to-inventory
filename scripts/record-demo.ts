/**
 * Records demo.mp4: a real session of the app in Chrome, driven by Playwright.
 *
 * Nothing is mocked. The script uploads a hard-set invoice, waits for the real
 * agent run, edits and approves the drafts, applies them to the Square sandbox
 * and reads the new counts back from Square. Captions and a cursor marker are
 * overlaid on the page; the wait for the agent is sped up and labelled. The
 * closing card is built from the latest files in evals/results/.
 *
 * It writes to the Square SANDBOX and costs one agent run (about $0.05).
 *
 *   npm run build && npm run start      in one terminal
 *   npm run demo                        in another
 *   npm run seed:square                 afterwards, to reset sandbox stock
 */
import "dotenv/config";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { chromium, type Locator, type Page } from "playwright-core";
import { SquareCatalog } from "../src/square/catalog";
import { createSandboxClient, resolveLocation } from "../src/square/client";

const APP = process.env.DEMO_URL ?? "http://localhost:3000";
const INVOICE = path.resolve("evals/invoices/14-handwritten-short.jpg");
const OUT = path.resolve("demo.mp4");
const FRAMES = path.resolve("data/demo-frames");
const SPEED = 4;
const VIEW = { width: 1280, height: 720 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- overlay: caption bar, "sped up" badge, cursor marker ----

let cursor = { x: 640, y: 300 };

async function overlay(page: Page, state: { caption?: string; badge?: string }) {
  await page.evaluate(
    ({ state, cursor }) => {
      let root = document.getElementById("demo-overlay");
      if (!root) {
        root = document.createElement("div");
        root.id = "demo-overlay";
        root.innerHTML = `
          <style>
            #demo-caption { position: fixed; left: 0; right: 0; bottom: 0; z-index: 99998; padding: 15px 56px 17px; background: rgba(15, 23, 32, 0.94); color: #fff; font: 600 21px/1.35 -apple-system, "Helvetica Neue", sans-serif; text-align: center; letter-spacing: 0.1px; }
            #demo-caption:empty, #demo-badge:empty { display: none; }
            #demo-badge { position: fixed; top: 9px; left: 50%; transform: translateX(-50%); z-index: 99998; padding: 7px 14px; border-radius: 999px; background: #b45309; color: #fff; font: 700 15px -apple-system, "Helvetica Neue", sans-serif; }
            #demo-cursor { position: fixed; z-index: 99999; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; background: rgba(220, 38, 38, 0.35); border: 2px solid rgba(220, 38, 38, 0.9); pointer-events: none; transition: transform 0.12s; }
            /* The app's apply bar sticks to the bottom of the window; keep it above the caption. */
            .applybar { bottom: 92px !important; }
            #demo-cursor.down { transform: scale(0.6); background: rgba(220, 38, 38, 0.7); }
          </style>
          <div id="demo-caption"></div><div id="demo-badge"></div><div id="demo-cursor"></div>`;
        document.body.appendChild(root);
        const dot = root.querySelector<HTMLElement>("#demo-cursor")!;
        dot.style.left = `${cursor.x}px`;
        dot.style.top = `${cursor.y}px`;
        document.addEventListener("mousemove", (e) => { dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; }, true);
        document.addEventListener("mousedown", () => dot.classList.add("down"), true);
        document.addEventListener("mouseup", () => dot.classList.remove("down"), true);
      }
      if (state.caption !== undefined) root.querySelector("#demo-caption")!.textContent = state.caption;
      if (state.badge !== undefined) root.querySelector("#demo-badge")!.textContent = state.badge;
    },
    { state, cursor },
  );
}

/** Shows a caption and holds on it. */
async function say(page: Page, caption: string, ms: number) {
  await overlay(page, { caption });
  await sleep(ms);
}

async function moveTo(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Demo target is not visible.");
  cursor = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(cursor.x, cursor.y, { steps: 24 });
  await sleep(250);
}

async function click(page: Page, target: Locator) {
  await moveTo(page, target);
  await page.mouse.down();
  await sleep(120);
  await page.mouse.up();
}

/** Smooth-scrolls so the element sits near the top of the window. */
async function scrollTo(page: Page, target: Locator, offset = 84) {
  await target.evaluate((el, offset) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset, behavior: "smooth" }), offset);
  await sleep(1000);
}

// ---- closing card, from the eval result files ----

function readResults(set: "easy" | "hard") {
  const text = fs.readFileSync(path.resolve(`evals/results/square-${set}.md`), "utf8");
  const rows = new Map<string, string>();
  for (const line of text.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length === 4 && cells[1] && !cells[1].startsWith("-")) rows.set(cells[1], cells[2]!);
  }
  const header = text.split("\n")[0]!;
  const get = (metric: string) => {
    const value = rows.get(metric);
    if (!value) throw new Error(`"${metric}" not found in the ${set} results file.`);
    return value;
  };
  return { get, model: /Model `([^`]+)`/.exec(header)?.[1], runs: /(\d+ invoices x \d+ trial)/.exec(header)?.[1], date: /(\d{4}-\d{2}-\d{2})/.exec(header)?.[1] };
}

function resultsCard() {
  const easy = readResults("easy");
  const hard = readResults("hard");
  const metrics: Array<[label: string, key: string]> = [
    ["Line items matched to the right product", "Line-item match accuracy"],
    ["Quantity correct", "Quantity accuracy (of all matchable lines)"],
    ["Unmatched lines correctly flagged", "Unmatched lines correctly flagged"],
    ["Wrong proposals (silent guesses)", "Wrong proposals (silent guesses)"],
    ["Runs fully correct", "Runs fully correct"],
    ["Avg time per invoice", "Avg latency per invoice"],
    ["Avg model cost per invoice", "Avg cost per invoice"],
  ];
  const body = metrics.map(([label, key]) => `<tr><td>${label}</td><td>${easy.get(key)}</td><td>${hard.get(key)}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; height: 100vh; display: flex; flex-direction: column; justify-content: center; background: #0f1720; color: #f4f4f1; font-family: -apple-system, "Helvetica Neue", sans-serif; padding: 0 110px; box-sizing: border-box; }
    h1 { font-size: 34px; margin: 0 0 6px; }
    p { margin: 0; color: #a8b3bf; font-size: 17px; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; margin: 26px 0 22px; font-size: 21px; }
    th { text-align: right; font-size: 14px; letter-spacing: 1px; text-transform: uppercase; color: #a8b3bf; padding: 0 0 10px; }
    th:first-child, td:first-child { text-align: left; }
    td { padding: 10px 0; border-top: 1px solid #2a3644; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
    td:first-child { font-weight: 400; color: #dfe5ea; }
  </style></head><body>
    <h1>Eval results</h1>
    <p>${easy.model} · ${easy.runs}s per set · live Square sandbox catalog · run ${easy.date}</p>
    <table><thead><tr><th></th><th>Easy set</th><th>Hard set</th></tr></thead><tbody>${body}</tbody></table>
    <p>All invoices are synthetic and the phone photos are simulated. Square sandbox only.</p>
    <p>github.com/lkhellah/invoice-to-inventory</p>
  </body></html>`;
}

// ---- recording ----

async function main() {
  // A stuck browser step should end the run, not hang it.
  setTimeout(() => {
    console.error("Demo recording timed out after 5 minutes.");
    process.exit(1);
  }, 5 * 60_000).unref();
  if (!ffmpegPath) throw new Error("ffmpeg-static did not provide a binary.");
  const card = resultsCard(); // fail early if the result files are missing

  const square = createSandboxClient();
  const catalog = new SquareCatalog(square, (await resolveLocation(square)).id, 0);

  fs.rmSync(FRAMES, { recursive: true, force: true });
  fs.mkdirSync(FRAMES, { recursive: true });

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1.5 });
  const page = await context.newPage();
  await page.goto(APP);
  await page.getByRole("heading", { name: "Receive a delivery" }).waitFor();
  await sleep(600);

  // Chrome's own screencast: a frame whenever the page repaints.
  const frames: Array<{ file: string; t: number }> = [];
  const fast: Array<{ from: number; to: number }> = [];
  const cdp = await context.newCDPSession(page);
  cdp.on("Page.screencastFrame", (frame) => {
    const file = path.join(FRAMES, `${String(frames.length).padStart(6, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(frame.data, "base64"));
    frames.push({ file, t: Date.now() });
    cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, everyNthFrame: 1 });

  // 1. Intro and upload.
  await say(page, "Invoice to Inventory: an AI agent drafts Square stock updates from a supplier invoice. A person approves every change.", 4500);
  await overlay(page, { caption: "Upload a delivery invoice. This one is a photo with handwritten corrections." });
  await moveTo(page, page.locator('input[type="file"]'));
  await page.locator('input[type="file"]').setInputFiles(INVOICE);
  await sleep(1800);
  await click(page, page.getByRole("button", { name: "Upload invoice" }));
  await page.waitForURL(/\/invoices\/\d+$/);
  const invoiceId = Number(page.url().split("/").pop());
  await page.getByText("The agent is reading the invoice").waitFor();
  await say(page, "The agent (Claude Sonnet 5.5) reads the image and calls tools: search the catalog, check stock, then propose or flag each line.", 4000);

  // 2. While it works, look at the invoice itself.
  await page.goto(`${APP}/api/invoices/${invoiceId}/file`);
  await page.evaluate(() => {
    document.body.style.cssText = "margin:0;background:#22262b;";
    const img = document.querySelector("img")!;
    img.style.cssText = "display:block;width:1120px;height:auto;margin:0 auto;cursor:default;";
    window.scrollTo(0, 60);
  });
  await overlay(page, { caption: "The invoice it is reading: quantities corrected in pen, and one line refused at the door." });
  await sleep(1500);
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "smooth" }));
  await sleep(4800);

  // 3. Back to the app; fast-forward the rest of the wait.
  await page.goto(`${APP}/invoices/${invoiceId}`);
  await page.locator("h1").waitFor();
  await sleep(400);
  const proposalsHeading = page.getByRole("heading", { name: "Proposed stock updates" });
  if (await page.getByText("The agent is reading the invoice").isVisible()) {
    await overlay(page, { caption: "Waiting for the agent to finish.", badge: `Sped up ${SPEED}×` });
    await sleep(300);
    const from = Date.now();
    await proposalsHeading.waitFor({ timeout: 180_000 });
    fast.push({ from, to: Date.now() });
    await sleep(300);
  } else {
    await proposalsHeading.waitFor({ timeout: 180_000 });
  }

  const detail = (await (await fetch(`${APP}/api/invoices/${invoiceId}`)).json()) as {
    adjustments: Array<{ id: number; variation_id: string; item_name: string; quantity: number; current_count: number; reasoning: string }>;
    flags: unknown[];
    run: { latency_ms: number };
  };
  const { adjustments, flags } = detail;
  if (adjustments.length === 0) throw new Error("The agent proposed nothing; re-run the demo.");

  // 4. The drafts.
  await overlay(page, { badge: "" });
  await say(page, `Done in ${(detail.run.latency_ms / 1000).toFixed(0)} seconds. The agent summarises what it drafted and what it flagged.`, 4200);
  await scrollTo(page, proposalsHeading);
  await say(page, "Each draft shows the item, current → new count, the agent's confidence and its reasoning.", 5000);
  if (adjustments.some((a) => /hand|pen|correct/i.test(a.reasoning))) {
    await moveTo(page, page.locator("td.reasoning").first());
    await say(page, "It read the pen correction and used the handwritten quantity, converting cases to single cartons.", 5000);
  }

  // 5. Flagged lines.
  if (flags.length > 0) {
    await scrollTo(page, page.getByRole("heading", { name: /Needs your attention/ }));
    await say(page, "Lines the agent will not turn into a stock update are flagged for the owner, with the reason.", 5500);
    await scrollTo(page, proposalsHeading);
  }

  // 6. Edit one quantity, approve, apply.
  const edited = adjustments[adjustments.length - 1]!;
  const approvedQuantity = (a: (typeof adjustments)[number]) => (a === edited && a.quantity > 1 ? a.quantity - 1 : a.quantity);
  if (edited.quantity > 1) {
    const input = page.getByLabel(`Quantity to add for ${edited.item_name}`);
    await overlay(page, { caption: `The owner can correct a quantity before approving. Here: ${edited.quantity} → ${edited.quantity - 1}.` });
    await click(page, input);
    await input.press("ControlOrMeta+a");
    await sleep(300);
    await input.pressSequentially(String(edited.quantity - 1), { delay: 150 });
    await sleep(2800);
  }
  await overlay(page, { caption: "Approve line by line. Nothing has been sent to Square yet." });
  for (let i = 0; i < adjustments.length; i++) {
    await click(page, page.getByRole("button", { name: "Approve", exact: true }).first());
    await page.getByText("Approved", { exact: true }).nth(i).waitFor();
    await sleep(500);
  }
  await sleep(1200);

  const apply = page.getByRole("button", { name: /Apply \d+ approved to Square/ });
  await overlay(page, { caption: "Apply sends only the approved lines to Square's Inventory API (sandbox)." });
  await moveTo(page, apply);
  await sleep(1300);
  await click(page, apply);
  await page.getByText("Applied to Square").nth(adjustments.length - 1).waitFor({ timeout: 60_000 });
  await scrollTo(page, proposalsHeading, 70);
  cursor = { x: 700, y: 82 };
  await page.mouse.move(cursor.x, cursor.y, { steps: 24 });
  await sleep(1000);

  // 7. Independent read-back from Square.
  const after = await catalog.getCounts(adjustments.map((a) => a.variation_id));
  for (const a of adjustments) {
    if (after[a.variation_id] !== a.current_count + approvedQuantity(a)) throw new Error(`Square count for ${a.item_name} is ${after[a.variation_id]}, expected ${a.current_count + approvedQuantity(a)}.`);
  }
  await say(page, `Read back from Square's Inventory API: ${adjustments.map((a) => `${a.item_name} ${a.current_count} → ${after[a.variation_id]}`).join(" · ")}`, 6000);

  // 8. Trace.
  const trace = page.locator("summary");
  await scrollTo(page, page.getByRole("heading", { name: "Agent run" }));
  await overlay(page, { caption: "Every model and tool call is traced: inputs, outputs, latency, tokens and cost." });
  await click(page, trace);
  await scrollTo(page, trace, 70);
  await sleep(3800);

  // 9. Closing card.
  await page.setContent(card);
  await sleep(8000);
  const end = Date.now();
  await cdp.send("Page.stopScreencast");
  await browser.close();

  // ---- assemble: frame durations from capture times, the wait divided by SPEED ----
  const scaled = (from: number, to: number) => {
    let ms = to - from;
    for (const segment of fast) {
      const overlap = Math.min(to, segment.to) - Math.max(from, segment.from);
      if (overlap > 0) ms -= overlap * (1 - 1 / SPEED);
    }
    return ms / 1000;
  };
  let total = 0;
  const list = frames.map((frame, i) => {
    const seconds = Math.max(0.001, scaled(frame.t, frames[i + 1]?.t ?? end));
    total += seconds;
    return `file '${frame.file}'\nduration ${seconds.toFixed(4)}`;
  });
  list.push(`file '${frames[frames.length - 1]!.file}'`);
  const listFile = path.join(FRAMES, "frames.txt");
  fs.writeFileSync(listFile, list.join("\n") + "\n");

  execFileSync(
    ffmpegPath as unknown as string,
    ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-vf", "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-movflags", "+faststart", "-an", OUT],
    { stdio: "inherit" },
  );
  fs.rmSync(FRAMES, { recursive: true, force: true });

  const waited = fast.reduce((n, s) => n + (s.to - s.from), 0) / 1000;
  console.log(`Wrote ${path.relative(process.cwd(), OUT)}: ${total.toFixed(1)}s from ${frames.length} frames, ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB.`);
  console.log(`Invoice #${invoiceId}: ${adjustments.length} proposed, ${flags.length} flagged. ${waited.toFixed(1)}s of waiting shown at ${SPEED}x.`);
  console.log("Sandbox stock was changed. Run `npm run seed:square` to reset it.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
