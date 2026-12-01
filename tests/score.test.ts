import { describe, expect, it } from "vitest";
import type { Expected } from "../evals/dataset";
import { EVAL_SETS } from "../evals/sets";
import { CAFE_CATALOG } from "../seed/catalog";
import { pct, scoreInvoice } from "../src/evals/score";

const expected: Expected = {
  adjustments: [
    { sku: "MLK-OAT-32", quantity: 12 },
    { sku: "MLK-WHL-GAL", quantity: 3 },
  ],
  flags: [{ match: "danish", category: "not_in_catalog", why: "not stocked" }],
};

describe("scoreInvoice", () => {
  it("gives full marks to a perfect run", () => {
    const score = scoreInvoice(expected, {
      adjustments: [
        { sku: "MLK-OAT-32", quantity: 12 },
        { sku: "MLK-WHL-GAL", quantity: 3 },
      ],
      flags: [{ lineText: "B-19 Almond Danish 12 EA", category: "not_in_catalog" }],
    });
    expect(score).toMatchObject({ correctMatches: 2, correctQuantities: 2, correctFlags: 1, correctCategories: 1, wrongProposals: [], misses: [] });
  });

  it("separates a right match with a wrong quantity from a missed match", () => {
    const score = scoreInvoice(expected, { adjustments: [{ sku: "MLK-OAT-32", quantity: 1 }], flags: [] });
    expect(score).toMatchObject({ correctMatches: 1, correctQuantities: 0, correctFlags: 0 });
    expect(score.misses).toHaveLength(3);
  });

  it("counts a guess on a line that should have been flagged as a wrong proposal", () => {
    const score = scoreInvoice(expected, {
      adjustments: [
        { sku: "MLK-OAT-32", quantity: 12 },
        { sku: "MLK-WHL-GAL", quantity: 3 },
        { sku: "PST-CRO-BTR", quantity: 12 },
      ],
      flags: [],
    });
    expect(score.wrongProposals).toEqual(["PST-CRO-BTR"]);
    expect(score.correctFlags).toBe(0);
  });

  it("credits a flag with the wrong category as flagged but not categorised", () => {
    const score = scoreInvoice(expected, { adjustments: [], flags: [{ lineText: "almond danish", category: "other" }] });
    expect(score).toMatchObject({ correctFlags: 1, correctCategories: 0 });
  });

  it("formats percentages", () => {
    expect(pct(3, 4)).toBe("75% (3/4)");
    expect(pct(0, 0)).toBe("n/a");
  });
});

describe("eval datasets", () => {
  const skus = new Set(CAFE_CATALOG.flatMap((item) => item.variations.map((v) => v.sku)));
  const all = [...EVAL_SETS.easy.invoices, ...EVAL_SETS.hard.invoices];

  it("has 10 easy and 10 hard invoices with unique ids", () => {
    expect(EVAL_SETS.easy.invoices).toHaveLength(10);
    expect(EVAL_SETS.hard.invoices).toHaveLength(10);
    expect(new Set(all.map((i) => i.id)).size).toBe(20);
  });

  it("expects only SKUs that exist in the seed catalog, each at most once per invoice", () => {
    for (const invoice of all) {
      const expected = invoice.expected.adjustments.map((a) => a.sku);
      for (const sku of expected) expect(skus.has(sku), `${invoice.id}: ${sku}`).toBe(true);
      expect(new Set(expected).size, invoice.id).toBe(expected.length);
    }
  });

  it("accounts for every printed line as either an adjustment or a flag", () => {
    for (const invoice of all) {
      expect(invoice.expected.adjustments.length + invoice.expected.flags.length, invoice.id).toBe(invoice.lines.length);
    }
  });

  it("has flag patterns that each match exactly one printed line, except for duplicates", () => {
    for (const invoice of all) {
      for (const flag of invoice.expected.flags) {
        const hits = invoice.lines.filter((line) => new RegExp(flag.match, "i").test(`${line.code} ${line.description}`)).length;
        const isDuplicate = flag.category === "duplicate";
        expect(hits, `${invoice.id} /${flag.match}/`).toBe(isDuplicate ? 2 : 1);
      }
    }
  });

  it("covers the hard cases: photos, handwriting, multi-page, a credit line", () => {
    const hard = EVAL_SETS.hard.invoices;
    expect(hard.filter((i) => i.photo && i.photo !== "scan")).toHaveLength(3);
    expect(hard.filter((i) => i.lines.some((l) => l.hand?.qty || l.hand?.unit))).toHaveLength(2);
    expect(hard.filter((i) => i.expected.flags.filter((f) => f.category === "ambiguous").length >= 2)).toHaveLength(2);
    expect(hard.some((i) => i.lines.length > 14)).toBe(true);
    expect(hard.some((i) => i.lines.some((l) => l.qty < 0))).toBe(true);
  });

  it("accepts any of several flag categories when the dataset lists them", () => {
    const expectedFlag: Expected = { adjustments: [], flags: [{ match: "hazelnut", category: ["not_received", "other"], why: "return" }] };
    expect(scoreInvoice(expectedFlag, { adjustments: [], flags: [{ lineText: "CR Hazelnut", category: "other" }] }).correctCategories).toBe(1);
    expect(scoreInvoice(expectedFlag, { adjustments: [], flags: [{ lineText: "CR Hazelnut", category: "ambiguous" }] }).correctCategories).toBe(0);
  });
});
