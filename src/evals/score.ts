import type { Expected } from "../../evals/dataset";

export interface AgentOutput {
  adjustments: Array<{ sku: string; quantity: number }>;
  flags: Array<{ lineText: string; category: string }>;
}

export interface InvoiceScore {
  /** Lines that should be matched to a catalog item. */
  expectedMatches: number;
  /** ...of which the agent proposed the right SKU. */
  correctMatches: number;
  /** ...of which the quantity, in stock units, was also right. */
  correctQuantities: number;
  /** Lines that should be flagged rather than proposed. */
  expectedFlags: number;
  /** ...of which the agent flagged. */
  correctFlags: number;
  /** ...of which the flag category was also the expected one. */
  correctCategories: number;
  /** Proposed SKUs that should not have been proposed at all: silent guesses. */
  wrongProposals: string[];
  /** Human-readable list of what went wrong, empty when perfect. */
  misses: string[];
}

/** Compares one agent run with the expected outcome for that invoice. */
export function scoreInvoice(expected: Expected, actual: AgentOutput): InvoiceScore {
  const misses: string[] = [];
  const proposed = new Map(actual.adjustments.map((a) => [a.sku, a.quantity]));

  let correctMatches = 0;
  let correctQuantities = 0;
  for (const want of expected.adjustments) {
    const got = proposed.get(want.sku);
    if (got === undefined) {
      misses.push(`${want.sku}: not proposed (expected +${want.quantity})`);
      continue;
    }
    correctMatches++;
    if (got === want.quantity) correctQuantities++;
    else misses.push(`${want.sku}: proposed +${got}, expected +${want.quantity}`);
  }

  const expectedSkus = new Set(expected.adjustments.map((a) => a.sku));
  const wrongProposals = [...proposed.keys()].filter((sku) => !expectedSkus.has(sku));
  for (const sku of wrongProposals) misses.push(`${sku}: proposed +${proposed.get(sku)} but should not have been proposed`);

  let correctFlags = 0;
  let correctCategories = 0;
  for (const want of expected.flags) {
    const pattern = new RegExp(want.match, "i");
    const hits = actual.flags.filter((f) => pattern.test(f.lineText));
    if (hits.length === 0) {
      misses.push(`/${want.match}/: not flagged (${want.why})`);
      continue;
    }
    correctFlags++;
    const accepted = Array.isArray(want.category) ? want.category : [want.category];
    if (hits.some((f) => (accepted as string[]).includes(f.category))) correctCategories++;
    else misses.push(`/${want.match}/: flagged as ${hits[0]!.category}, expected ${accepted.join(" or ")}`);
  }

  return {
    expectedMatches: expected.adjustments.length,
    correctMatches,
    correctQuantities,
    expectedFlags: expected.flags.length,
    correctFlags,
    correctCategories,
    wrongProposals,
    misses,
  };
}

export const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(0)}% (${n}/${d})`);
