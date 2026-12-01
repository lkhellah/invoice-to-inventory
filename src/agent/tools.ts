import type Anthropic from "@anthropic-ai/sdk";
import type { Store } from "../db/store";
import { CONFIDENCE_THRESHOLD, FLAG_CATEGORIES, type CatalogPort, type FlagCategory } from "../types";
import { searchVariations } from "./search";

/**
 * The agent's tools. None of them can write to Square: propose_adjustment and
 * flag_unmatched only insert rows in SQLite, and the CatalogPort methods used
 * here are read-only.
 */

export interface ToolContext {
  invoiceId: number;
  store: Store;
  catalog: CatalogPort;
}

export interface ToolResult {
  content: string;
  isError: boolean;
}

/** Thrown for problems the model can fix; the message is sent back to it. */
class ToolInputError extends Error {}

const ok = (value: unknown): ToolResult => ({ content: JSON.stringify(value), isError: false });

export const TOOL_DEFINITIONS: Anthropic.Beta.BetaTool[] = [
  {
    name: "record_line_items",
    description:
      "Record the product lines you read from the invoice. Call this once, first, with every product line. " +
      "Each recorded line must later be resolved with exactly one propose_adjustment or flag_unmatched call. " +
      "Do not record fees, taxes, deposits, subtotals or totals.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        lines: {
          type: "array",
          items: {
            type: "object",
            properties: {
              line_number: { type: "integer", description: "1-based position of the product line on the invoice." },
              line_text: { type: "string", description: "The line as printed, including item code, quantity and unit." },
              description: { type: "string", description: "The product description as printed." },
              quantity: { type: ["number", "null"], description: "Quantity actually shipped/delivered, in the invoice's unit. Null if unreadable." },
              unit: { type: ["string", "null"], description: "Unit of measure as printed, e.g. CS, EA, DZ. Null if not stated." },
            },
            required: ["line_number", "line_text", "description", "quantity", "unit"],
            additionalProperties: false,
          },
        },
      },
      required: ["lines"],
      additionalProperties: false,
    },
  },
  {
    name: "search_catalog",
    description:
      "Search the cafe's Square catalog. Returns candidate variations with variation_id, item name, variation name, SKU and a 0-1 match score. " +
      "The variation name states what ONE unit of stock is (e.g. '12 oz, sleeve of 50'). Tolerates typos and prefixes, " +
      "but not abbreviations like 'SF' or 'H&H': expand those yourself. An empty result means nothing similar is in the catalog.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Product words, e.g. 'oat milk 32 oz'." } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_inventory",
    description: "Get current in-stock counts from Square for one or more variation_ids, in each variation's own stock unit.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { variation_ids: { type: "array", items: { type: "string" } } },
      required: ["variation_ids"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_adjustment",
    description:
      "Propose adding received stock for one invoice line. Saved as PENDING for the owner to review; nothing changes in Square. " +
      `A proposal with confidence below ${CONFIDENCE_THRESHOLD} or for a variation already proposed on this invoice is stored as a flag instead.`,
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        line_number: { type: "integer", description: "The recorded line this resolves." },
        variation_id: { type: "string", description: "A variation_id returned by search_catalog." },
        quantity: { type: "integer", description: "Units of stock to ADD, converted into the variation's stock unit. Must be a positive whole number." },
        unit: { type: "string", description: "The stock unit the quantity is in, e.g. '32 oz carton' or 'sleeve of 50'." },
        confidence: { type: "number", description: "0-1. How sure you are that both the match and the converted quantity are right." },
        reasoning: { type: "string", description: "One or two sentences for the owner: why this item, and the unit arithmetic." },
      },
      required: ["line_number", "variation_id", "quantity", "unit", "confidence", "reasoning"],
      additionalProperties: false,
    },
  },
  {
    name: "flag_unmatched",
    description: "Flag an invoice line for the owner instead of proposing a stock change. Use whenever you cannot match or convert a line with confidence.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        line_number: { type: "integer", description: "The recorded line this resolves." },
        line_text: { type: "string", description: "The line as printed." },
        category: { type: "string", enum: FLAG_CATEGORIES },
        reason: { type: "string", description: "What the owner needs to know to resolve it, including the closest candidates if any." },
      },
      required: ["line_number", "line_text", "category", "reason"],
      additionalProperties: false,
    },
  },
];

// ---- input helpers: strict tool use guarantees the schema; these guard the values ----

const str = (v: unknown, field: string) => {
  if (typeof v !== "string" || !v.trim()) throw new ToolInputError(`${field} must be a non-empty string.`);
  return v.trim();
};
const int = (v: unknown, field: string) => {
  if (typeof v !== "number" || !Number.isInteger(v)) throw new ToolInputError(`${field} must be a whole number.`);
  return v;
};

function requireOpenLine(ctx: ToolContext, lineNumber: number) {
  const line = ctx.store.getLineItem(ctx.invoiceId, lineNumber);
  if (!line) throw new ToolInputError(`Line ${lineNumber} has not been recorded. Call record_line_items first.`);
  if (line.status !== "unresolved") throw new ToolInputError(`Line ${lineNumber} is already resolved (${line.status}). Each line gets exactly one outcome.`);
  return line;
}

// ---- implementations ----

function recordLineItems(input: Record<string, unknown>, ctx: ToolContext): ToolResult {
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new ToolInputError("lines must be a non-empty array.");
  const seen = new Set<number>();
  const lines = (input.lines as Record<string, unknown>[]).map((l) => {
    const lineNumber = int(l.line_number, "line_number");
    if (seen.has(lineNumber)) throw new ToolInputError(`line_number ${lineNumber} appears twice. Give every line its own number, even if two lines look identical.`);
    seen.add(lineNumber);
    return {
      lineNumber,
      lineText: str(l.line_text, "line_text"),
      description: str(l.description, "description"),
      quantity: typeof l.quantity === "number" ? l.quantity : null,
      unit: typeof l.unit === "string" ? l.unit : null,
    };
  });
  for (const line of lines) {
    const existing = ctx.store.getLineItem(ctx.invoiceId, line.lineNumber);
    if (existing && existing.status !== "unresolved") throw new ToolInputError(`Line ${line.lineNumber} is already resolved and cannot be re-recorded.`);
  }
  ctx.store.db.transaction(() => lines.forEach((line) => ctx.store.upsertLineItem(ctx.invoiceId, line)))();
  return ok({ recorded: lines.length, line_numbers: lines.map((l) => l.lineNumber) });
}

async function searchCatalog(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const query = str(input.query, "query");
  const hits = searchVariations(await ctx.catalog.listVariations(), query);
  return ok({
    query,
    candidates: hits.map((h) => ({
      variation_id: h.variationId,
      item: h.itemName,
      variation: h.variationName,
      sku: h.sku,
      category: h.category,
      score: h.score,
    })),
  });
}

async function getInventory(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  if (!Array.isArray(input.variation_ids) || input.variation_ids.length === 0) throw new ToolInputError("variation_ids must be a non-empty array.");
  const ids = input.variation_ids.map((id) => str(id, "variation_id"));
  const known = new Map((await ctx.catalog.listVariations()).map((v) => [v.variationId, v]));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) throw new ToolInputError(`Unknown variation_id(s): ${unknown.join(", ")}. Use ids returned by search_catalog.`);
  const counts = await ctx.catalog.getCounts(ids);
  return ok({
    counts: ids.map((id) => ({ variation_id: id, item: known.get(id)!.itemName, variation: known.get(id)!.variationName, in_stock: counts[id] ?? 0 })),
  });
}

async function proposeAdjustment(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const line = requireOpenLine(ctx, int(input.line_number, "line_number"));
  const variationId = str(input.variation_id, "variation_id");
  const unit = str(input.unit, "unit");
  const reasoning = str(input.reasoning, "reasoning");
  const confidence = input.confidence;
  if (typeof confidence !== "number" || confidence < 0 || confidence > 1) throw new ToolInputError("confidence must be a number between 0 and 1.");
  const quantity = input.quantity;
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity <= 0) {
    throw new ToolInputError("quantity must be a positive whole number of stock units. If the conversion is not a whole number, or nothing was received, call flag_unmatched instead.");
  }

  const variation = (await ctx.catalog.listVariations()).find((v) => v.variationId === variationId);
  if (!variation) throw new ToolInputError(`Unknown variation_id ${variationId}. Only use ids returned by search_catalog; if nothing fits, call flag_unmatched.`);
  const label = `${variation.itemName} (${variation.variationName}, ${variation.sku})`;

  // Guardrails enforced in code, not left to the prompt.
  if (confidence < CONFIDENCE_THRESHOLD) {
    ctx.store.createFlag({
      invoiceId: ctx.invoiceId,
      lineItemId: line.id,
      lineText: line.line_text,
      category: "low_confidence",
      reason: `Agent's best guess was +${quantity} ${label} at confidence ${confidence}. ${reasoning}`,
      source: "harness",
    });
    return ok({ status: "flagged_low_confidence", note: `Confidence ${confidence} is below ${CONFIDENCE_THRESHOLD}, so line ${line.line_number} was stored as a flag for the owner, not as an adjustment.` });
  }

  const earlier = ctx.store.findAdjustmentForVariation(ctx.invoiceId, variationId);
  if (earlier) {
    const earlierLine = ctx.store.listLineItems(ctx.invoiceId).find((l) => l.id === earlier.line_item_id);
    ctx.store.createFlag({
      invoiceId: ctx.invoiceId,
      lineItemId: line.id,
      lineText: line.line_text,
      category: "duplicate",
      reason: `Line ${earlierLine?.line_number ?? "?"} already adds ${earlier.quantity} ${label}. This line would add ${quantity} more; confirm it is not a duplicate. ${reasoning}`,
      source: "harness",
    });
    return ok({ status: "flagged_duplicate", note: `${label} was already proposed on line ${earlierLine?.line_number ?? "?"}, so line ${line.line_number} was stored as a possible-duplicate flag for the owner.` });
  }

  const counts = await ctx.catalog.getCounts([variationId]);
  const current = counts[variationId] ?? 0;
  const id = ctx.store.createAdjustment({
    invoiceId: ctx.invoiceId,
    lineItemId: line.id,
    variationId,
    sku: variation.sku,
    itemName: variation.itemName,
    variationName: variation.variationName,
    quantity,
    unit,
    confidence,
    reasoning,
    countAtProposal: current,
  });
  return ok({ status: "pending", adjustment_id: id, item: label, current_count: current, proposed_count: current + quantity });
}

function flagUnmatched(input: Record<string, unknown>, ctx: ToolContext): ToolResult {
  const line = requireOpenLine(ctx, int(input.line_number, "line_number"));
  const category = input.category as FlagCategory;
  if (!FLAG_CATEGORIES.includes(category)) throw new ToolInputError(`category must be one of: ${FLAG_CATEGORIES.join(", ")}.`);
  const id = ctx.store.createFlag({
    invoiceId: ctx.invoiceId,
    lineItemId: line.id,
    lineText: str(input.line_text, "line_text"),
    category,
    reason: str(input.reason, "reason"),
  });
  return ok({ status: "flagged", flag_id: id });
}

/**
 * Runs one tool call. Never throws: every failure, including a Square outage,
 * comes back as an error result the model can read and react to.
 */
export async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolResult> {
  try {
    if (typeof input !== "object" || input === null) throw new ToolInputError("Tool input must be an object.");
    const args = input as Record<string, unknown>;
    switch (name) {
      case "record_line_items":
        return recordLineItems(args, ctx);
      case "search_catalog":
        return await searchCatalog(args, ctx);
      case "get_inventory":
        return await getInventory(args, ctx);
      case "propose_adjustment":
        return await proposeAdjustment(args, ctx);
      case "flag_unmatched":
        return flagUnmatched(args, ctx);
      default:
        throw new ToolInputError(`Unknown tool "${name}".`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { content: err instanceof ToolInputError ? message : `Tool failed: ${message}. You may retry once; if it fails again, flag the affected line.`, isError: true };
  }
}
