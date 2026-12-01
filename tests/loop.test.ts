import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { runAgent, toPlainText, type ModelClient } from "../src/agent/loop";
import { line, setup } from "./helpers";

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type Turn = { text?: string; tools?: Array<{ name: string; input: unknown }>; stop?: string };

const OAT = "VAR-MLK-OAT-32";
const file = { data: Buffer.from("%PDF-fake"), mediaType: "application/pdf" };

/** A model that replays scripted turns and records the requests it was sent. */
function scripted(turns: Turn[]) {
  const requests: Params[] = [];
  let n = 0;
  const model: ModelClient = {
    async create(params) {
      requests.push(structuredClone(params));
      const turn = turns[Math.min(n, turns.length - 1)]!;
      n++;
      const content: unknown[] = [];
      if (turn.text) content.push({ type: "text", text: turn.text });
      (turn.tools ?? []).forEach((t, i) => content.push({ type: "tool_use", id: `tu_${n}_${i}`, name: t.name, input: t.input }));
      return {
        model: "claude-sonnet-5-5",
        stop_reason: turn.stop ?? (turn.tools?.length ? "tool_use" : "end_turn"),
        content,
        usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      } as unknown as Anthropic.Beta.BetaMessage;
    },
  };
  return { model, requests };
}

const record = { name: "record_line_items", input: { lines: [line(1, "Oat milk 12/cs", 2, "CS"), line(2, "Almond danish", 12, "EA")] } };
const proposeOat = { name: "propose_adjustment", input: { line_number: 1, variation_id: OAT, quantity: 24, unit: "32 oz carton", confidence: 0.95, reasoning: "2 x 12" } };
const flagDanish = { name: "flag_unmatched", input: { line_number: 2, line_text: "Almond danish 12 EA", category: "not_in_catalog", reason: "Not stocked." } };

describe("runAgent", () => {
  it("runs tools, saves pending rows and finishes with a summary", async () => {
    const { store, catalog, invoiceId } = setup();
    const { model, requests } = scripted([{ tools: [record] }, { tools: [{ name: "search_catalog", input: { query: "oat milk" } }] }, { tools: [proposeOat, flagDanish] }, { text: "1 proposed, 1 flagged." }]);

    const result = await runAgent({ invoiceId, file, store, catalog, model });

    expect(result).toMatchObject({ status: "completed", steps: 4, summary: "1 proposed, 1 flagged." });
    expect(store.listAdjustments(invoiceId)).toHaveLength(1);
    expect(store.listFlags(invoiceId)).toHaveLength(1);
    expect(store.getInvoice(invoiceId)?.status).toBe("needs_review");
    expect(catalog.counts[OAT]).toBe(10); // the agent never writes to Square

    // Both tool results of the parallel turn go back in ONE user message.
    const last = requests[3]!.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect((last.content as Array<{ type: string }>).map((b) => b.type)).toEqual(["tool_result", "tool_result"]);
    // The invoice is sent as a document block.
    expect((requests[0]!.messages[0]!.content as Array<{ type: string }>)[0]!.type).toBe("document");
  });

  it("traces every model call and tool call with latency, tokens and cost", async () => {
    const { store, catalog, invoiceId } = setup();
    const { model } = scripted([{ tools: [record] }, { tools: [proposeOat, flagDanish] }, { text: "done" }]);
    const { runId } = await runAgent({ invoiceId, file, store, catalog, model });

    const traces = store.listTraces(runId);
    expect(traces.filter((t) => t.kind === "model")).toHaveLength(3);
    expect(traces.filter((t) => t.kind === "tool").map((t) => t.name)).toEqual(["record_line_items", "propose_adjustment", "flag_unmatched"]);
    const modelCall = traces[0]!;
    expect(modelCall.input_tokens).toBe(1000);
    expect(modelCall.cost_usd).toBeCloseTo((1000 * 2 + 100 * 10) / 1e6);
    expect(modelCall.input_json).not.toContain(file.data.toString("base64").repeat(30)); // sanity: no huge payloads

    const run = store.getRun(runId)!;
    expect(run.cost_usd).toBeCloseTo(3 * 0.003);
    expect(run.output_tokens).toBe(300);
  });

  it("stops at the step cap and flags whatever is unresolved", async () => {
    const { store, catalog, invoiceId } = setup();
    const { model, requests } = scripted([{ tools: [record] }, { tools: [{ name: "search_catalog", input: { query: "oat" } }] }]); // searches forever

    const result = await runAgent({ invoiceId, file, store, catalog, model, maxSteps: 4 });

    expect(result.status).toBe("max_steps");
    expect(requests).toHaveLength(4);
    const flags = store.listFlags(invoiceId);
    expect(flags).toHaveLength(2);
    expect(flags.every((f) => f.source === "harness" && f.reason.includes("step limit"))).toBe(true);
    expect(store.unresolvedLineItems(invoiceId)).toEqual([]);
  });

  it("feeds tool errors back to the model so it can recover", async () => {
    const { store, catalog, invoiceId } = setup();
    const badPropose = { name: "propose_adjustment", input: { ...proposeOat.input, variation_id: "HALLUCINATED" } };
    const { model, requests } = scripted([{ tools: [record] }, { tools: [badPropose] }, { tools: [proposeOat, flagDanish] }, { text: "done" }]);

    const result = await runAgent({ invoiceId, file, store, catalog, model });

    expect(result.status).toBe("completed");
    const errorResult = (requests[2]!.messages.at(-1)!.content as Array<{ is_error?: boolean; content: string }>)[0]!;
    expect(errorResult.is_error).toBe(true);
    expect(errorResult.content).toContain("Unknown variation_id");
    expect(store.listTraces(result.runId).filter((t) => t.is_error)).toHaveLength(1);
  });

  it("nudges once if the model stops with lines unresolved, then flags them itself", async () => {
    const { store, catalog, invoiceId } = setup();
    const { model, requests } = scripted([{ tools: [record] }, { tools: [proposeOat] }, { text: "All done!" }]); // forgets line 2, twice

    const result = await runAgent({ invoiceId, file, store, catalog, model });

    expect(result.status).toBe("completed");
    expect(requests[3]!.messages.at(-1)!.content).toContain("still unresolved: 2 (Almond danish)");
    expect(store.listFlags(invoiceId)[0]).toMatchObject({ source: "harness", category: "other" });
    expect(store.unresolvedLineItems(invoiceId)).toEqual([]);
  });

  it("fails cleanly when the API throws, and records it", async () => {
    const { store, catalog, invoiceId } = setup();
    const model: ModelClient = {
      async create() {
        throw new Error("network down");
      },
    };
    const result = await runAgent({ invoiceId, file, store, catalog, model });

    expect(result).toMatchObject({ status: "failed", steps: 1 });
    expect(result.error).toContain("network down");
    expect(store.getInvoice(invoiceId)?.status).toBe("failed");
    expect(store.listTraces(result.runId)[0]).toMatchObject({ kind: "model", is_error: 1 });
  });

  it("fails on a refusal instead of looping", async () => {
    const { store, catalog, invoiceId } = setup();
    const { model } = scripted([{ stop: "refusal" }]);
    const result = await runAgent({ invoiceId, file, store, catalog, model });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("declined");
  });

  it("rejects unsupported file types", async () => {
    const { store, catalog, invoiceId } = setup();
    const { model, requests } = scripted([{ text: "x" }]);
    const result = await runAgent({ invoiceId, file: { data: Buffer.from("x"), mediaType: "text/csv" }, store, catalog, model });
    expect(result.status).toBe("failed");
    expect(requests).toHaveLength(0);
  });
});

describe("toPlainText", () => {
  it("strips markdown the summary would otherwise show as stray symbols", () => {
    expect(toPlainText("## Done\n- **Proposed:** 3 lines\n  - `SKU-1`: +2")).toBe("Done\n• Proposed: 3 lines\n  • SKU-1: +2");
  });
});
