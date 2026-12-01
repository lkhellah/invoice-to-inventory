import { describe, expect, it } from "vitest";
import { executeTool, TOOL_DEFINITIONS } from "../src/agent/tools";
import { line, setup } from "./helpers";

const OAT = "VAR-MLK-OAT-32";

const propose = (overrides: Record<string, unknown> = {}) => ({
  line_number: 1,
  variation_id: OAT,
  quantity: 24,
  unit: "32 oz carton",
  confidence: 0.95,
  reasoning: "2 cases x 12 cartons.",
  ...overrides,
});

async function withLines(...descriptions: string[]) {
  const s = setup();
  await executeTool("record_line_items", { lines: descriptions.map((d, i) => line(i + 1, d)) }, s.ctx);
  return s;
}

describe("tool definitions", () => {
  it("are all strict with closed schemas", () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });
});

describe("record_line_items", () => {
  it("stores lines as unresolved", async () => {
    const { store, invoiceId } = await withLines("Oat milk", "Whole milk");
    expect(store.listLineItems(invoiceId).map((l) => l.status)).toEqual(["unresolved", "unresolved"]);
  });

  it("rejects two lines sharing a number, so a duplicate line cannot be merged away", async () => {
    const { ctx } = setup();
    const result = await executeTool("record_line_items", { lines: [line(1, "Oat milk"), line(1, "Oat milk")] }, ctx);
    expect(result.isError).toBe(true);
  });
});

describe("search_catalog and get_inventory", () => {
  it("returns candidates with variation ids", async () => {
    const { ctx } = setup();
    const result = await executeTool("search_catalog", { query: "oat milk" }, ctx);
    expect(JSON.parse(result.content).candidates[0]).toMatchObject({ variation_id: OAT, sku: "MLK-OAT-32" });
  });

  it("returns current counts", async () => {
    const { ctx } = setup();
    const result = await executeTool("get_inventory", { variation_ids: [OAT] }, ctx);
    expect(JSON.parse(result.content).counts[0]).toMatchObject({ variation_id: OAT, in_stock: 10 });
  });

  it("rejects ids that are not in the catalog", async () => {
    const { ctx } = setup();
    expect((await executeTool("get_inventory", { variation_ids: ["MADE-UP"] }, ctx)).isError).toBe(true);
  });
});

describe("propose_adjustment", () => {
  it("saves a PENDING row with the count snapshot and does not touch Square", async () => {
    const { store, catalog, invoiceId, ctx } = await withLines("Oat milk 12/cs");
    const result = await executeTool("propose_adjustment", propose(), ctx);

    expect(JSON.parse(result.content)).toMatchObject({ status: "pending", current_count: 10, proposed_count: 34 });
    expect(store.listAdjustments(invoiceId)[0]).toMatchObject({ status: "pending", sku: "MLK-OAT-32", quantity: 24, count_at_proposal: 10 });
    expect(store.getLineItem(invoiceId, 1)?.status).toBe("proposed");
    expect(catalog.counts[OAT]).toBe(10);
    expect(catalog.appliedKeys.size).toBe(0);
  });

  it("stores a low-confidence proposal as a flag, never as an adjustment", async () => {
    const { store, invoiceId, ctx } = await withLines("Oat something");
    const result = await executeTool("propose_adjustment", propose({ confidence: 0.6 }), ctx);

    expect(JSON.parse(result.content).status).toBe("flagged_low_confidence");
    expect(store.listAdjustments(invoiceId)).toHaveLength(0);
    expect(store.listFlags(invoiceId)[0]).toMatchObject({ category: "low_confidence", source: "harness" });
    expect(store.getLineItem(invoiceId, 1)?.status).toBe("flagged");
  });

  it("stores a second proposal for the same variation as a duplicate flag", async () => {
    const { store, invoiceId, ctx } = await withLines("Oat milk 12/cs", "Oat milk 12/cs");
    await executeTool("propose_adjustment", propose({ line_number: 1 }), ctx);
    const result = await executeTool("propose_adjustment", propose({ line_number: 2 }), ctx);

    expect(JSON.parse(result.content).status).toBe("flagged_duplicate");
    expect(store.listAdjustments(invoiceId)).toHaveLength(1);
    expect(store.listFlags(invoiceId)[0]).toMatchObject({ category: "duplicate" });
  });

  it("rejects a hallucinated variation id", async () => {
    const { store, invoiceId, ctx } = await withLines("Mystery item");
    const result = await executeTool("propose_adjustment", propose({ variation_id: "NOPE" }), ctx);
    expect(result.isError).toBe(true);
    expect(store.listAdjustments(invoiceId)).toHaveLength(0);
    expect(store.getLineItem(invoiceId, 1)?.status).toBe("unresolved");
  });

  it.each([0, -3, 2.5])("rejects quantity %s", async (quantity) => {
    const { ctx } = await withLines("Oat milk");
    expect((await executeTool("propose_adjustment", propose({ quantity }), ctx)).isError).toBe(true);
  });

  it("rejects a line that was never recorded or is already resolved", async () => {
    const { ctx } = await withLines("Oat milk");
    expect((await executeTool("propose_adjustment", propose({ line_number: 9 }), ctx)).isError).toBe(true);
    await executeTool("propose_adjustment", propose(), ctx);
    expect((await executeTool("flag_unmatched", { line_number: 1, line_text: "x", category: "other", reason: "y" }, ctx)).isError).toBe(true);
  });
});

describe("flag_unmatched", () => {
  it("stores the flag and resolves the line", async () => {
    const { store, invoiceId, ctx } = await withLines("Almond danish");
    const result = await executeTool("flag_unmatched", { line_number: 1, line_text: "Almond danish 12 EA", category: "not_in_catalog", reason: "No danish in catalog." }, ctx);
    expect(result.isError).toBe(false);
    expect(store.listFlags(invoiceId)[0]).toMatchObject({ category: "not_in_catalog", source: "agent" });
    expect(store.getLineItem(invoiceId, 1)?.status).toBe("flagged");
  });
});

describe("executeTool error handling", () => {
  it("turns a Square failure into an error result instead of throwing", async () => {
    const { ctx, catalog } = setup();
    catalog.listVariations = async () => {
      throw new Error("Square 503");
    };
    const result = await executeTool("search_catalog", { query: "milk" }, ctx);
    expect(result).toMatchObject({ isError: true });
    expect(result.content).toContain("Square 503");
  });

  it("reports an unknown tool as an error result", async () => {
    const { ctx } = setup();
    expect((await executeTool("delete_everything", {}, ctx)).isError).toBe(true);
  });
});
