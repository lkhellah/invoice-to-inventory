import Anthropic from "@anthropic-ai/sdk";
import type { Store } from "../db/store";
import type { CatalogPort } from "../types";
import { costUsd } from "./pricing";
import { SYSTEM_PROMPT, USER_INSTRUCTION } from "./prompt";
import { executeTool, TOOL_DEFINITIONS } from "./tools";



export const MODEL = "claude-sonnet-5-5";
export const DEFAULT_MAX_STEPS = 12;

/** The one call the loop needs from the SDK, so tests can script the model. */
export interface ModelClient {
  create(params: Anthropic.Beta.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage>;
}

export function anthropicModelClient(client = new Anthropic()): ModelClient {
  return { create: (params) => client.beta.messages.create(params) };
}

export interface InvoiceFile {
  data: Buffer;
  /** application/pdf, image/png, image/jpeg, image/webp or image/gif */
  mediaType: string;
}

export interface RunResult {
  runId: number;
  status: "completed" | "max_steps" | "failed";
  steps: number;
  latencyMs: number;
  costUsd: number;
  error?: string;
  summary?: string;
}

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

function invoiceBlock(file: InvoiceFile): Anthropic.Beta.BetaContentBlockParam {
  const data = file.data.toString("base64");
  if (file.mediaType === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  }
  const imageType = IMAGE_TYPES.find((t) => t === file.mediaType);
  if (!imageType) throw new Error(`Unsupported invoice file type: ${file.mediaType}. Upload a PDF, PNG, JPEG, WebP or GIF.`);
  return { type: "image", source: { type: "base64", media_type: imageType, data } };
}

/** The summary is shown as plain text; the model sometimes answers in markdown anyway. */
export function toPlainText(markdown: string): string {
  return markdown
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^(\s*)[-*]\s+/gm, "$1• ")
    .trim();
}

/** Trace rows keep everything except the raw file bytes and encrypted thinking. */
function redact(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, v) => {
      if ((key === "data" || key === "signature") && typeof v === "string" && v.length > 200) return `<${v.length} chars omitted>`;
      return v;
    }),
  );
}

/**
 * Runs the agent on one invoice.
 *
 * Guarantees, all enforced here rather than in the prompt:
 *  - at most maxSteps model calls;
 *  - every model call and tool call is written to trace_events;
 *  - a tool failure is returned to the model as an error result, never thrown;
 *  - when the loop ends, no recorded line is left unresolved: anything the
 *    agent did not propose or flag is flagged by the harness.
 */
export async function runAgent(opts: {
  invoiceId: number;
  file: InvoiceFile;
  store: Store;
  catalog: CatalogPort;
  model: ModelClient;
  maxSteps?: number;
}): Promise<RunResult> {
  const { invoiceId, store, catalog, model } = opts;
  const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
  const runId = store.createRun(invoiceId, MODEL);
  const started = Date.now();
  const ctx = { invoiceId, store, catalog };

  let steps = 0;
  let status: RunResult["status"] = "max_steps";
  let error: string | undefined;
  let summary: string | undefined;
  let nudged = false;

  try {
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: [invoiceBlock(opts.file), { type: "text", text: USER_INSTRUCTION }] }];
    let traced = 0; // messages already written to a trace row

    while (steps < maxSteps) {
      steps++;

      // ---- model call ----
      const t0 = Date.now();
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await model.create({
          model: MODEL,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          tools: TOOL_DEFINITIONS,
          messages,
          thinking: { type: "adaptive" },
          output_config: { effort: "medium" },
          // Caches the growing prefix (tools, system, invoice file, earlier
          // turns), so each step re-reads it at the cache rate.
          cache_control: { type: "ephemeral" },
          // If a safety classifier declines the request, retry on the fallback
          // model server-side instead of failing the invoice.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
      } catch (err) {
        const message = err instanceof Anthropic.APIError ? `Claude API error ${err.status ?? ""}: ${err.message}` : String(err);
        store.addTrace({ runId, step: steps, kind: "model", name: MODEL, input: redact({ new_messages: messages.slice(traced) }), output: { error: message }, isError: true, latencyMs: Date.now() - t0 });
        throw new Error(message);
      }
      store.addTrace({
        runId,
        step: steps,
        kind: "model",
        name: response.model,
        input: redact({ new_messages: messages.slice(traced) }),
        output: redact({ stop_reason: response.stop_reason, content: response.content }),
        latencyMs: Date.now() - t0,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        costUsd: costUsd(response.model, response.usage),
      });
      traced = messages.length;

      if (response.stop_reason === "refusal") throw new Error(`The model declined to process this invoice (${response.stop_details?.category ?? "no category"}).`);
      if (response.stop_reason === "max_tokens") throw new Error("The model's reply was cut off at max_tokens.");

      // Echo the full content back, thinking blocks included and unmodified.
      messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
      const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();

      // ---- tool calls ----
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (toolUses.length > 0) {
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        // Sequential on purpose: duplicate detection depends on call order.
        for (const call of toolUses) {
          const t1 = Date.now();
          const result = await executeTool(call.name, call.input, ctx);
          store.addTrace({ runId, step: steps, kind: "tool", name: call.name, input: call.input, output: result.content, isError: result.isError, latencyMs: Date.now() - t1 });
          results.push({ type: "tool_result", tool_use_id: call.id, content: result.content, is_error: result.isError });
        }
        // All results for one assistant turn go back in a single user message.
        messages.push({ role: "user", content: results });
        continue;
      }

      // ---- the model says it is done: check its work ----
      const lines = store.listLineItems(invoiceId);
      const unresolved = lines.filter((l) => l.status === "unresolved");
      if ((lines.length === 0 || unresolved.length > 0) && !nudged) {
        nudged = true;
        messages.push({
          role: "user",
          content:
            lines.length === 0
              ? "No line items have been recorded yet. Call record_line_items with the invoice's product lines, then resolve each one. If the file is not a readable invoice, say so."
              : `These lines are still unresolved: ${unresolved.map((l) => `${l.line_number} (${l.description})`).join("; ")}. Resolve each with propose_adjustment or flag_unmatched.`,
        });
        continue;
      }
      if (lines.length === 0) throw new Error(`No line items could be read from this file. ${text}`.trim());
      status = "completed";
      summary = toPlainText(text);
      break;
    }
  } catch (err) {
    status = "failed";
    error = err instanceof Error ? err.message : String(err);
  }

  // Never drop a line silently: whatever is still open becomes a flag.
  for (const line of store.unresolvedLineItems(invoiceId)) {
    store.createFlag({
      invoiceId,
      lineItemId: line.id,
      lineText: line.line_text,
      category: "other",
      reason: status === "failed" ? `The agent run failed before reaching this line: ${error}` : `The agent stopped before resolving this line (step limit of ${maxSteps}).`,
      source: "harness",
    });
  }

  const latencyMs = Date.now() - started;
  store.finishRun(runId, { status, steps, latencyMs, error, summary });
  const hasLines = store.listLineItems(invoiceId).length > 0;
  store.setInvoiceStatus(invoiceId, hasLines ? "needs_review" : "failed", hasLines ? null : (error ?? "No line items found."));
  return { runId, status, steps, latencyMs, costUsd: store.getRun(runId)!.cost_usd, error, summary };
}
