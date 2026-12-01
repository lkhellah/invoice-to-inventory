import type { CatalogVariation } from "../types";

/**
 * Fuzzy catalog search, done locally over the full variation list.
 *
 * Square's own text search is prefix-only, so "vanila" or "hazlenut" return
 * nothing. A cafe catalog is small (tens of items), so ranking it in memory is
 * cheap and tolerates the typos supplier invoices are full of.
 */

export interface SearchHit extends CatalogVariation {
  /** 0..1, how well the query tokens are covered by this variation. */
  score: number;
}

const tokenize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .split(" ")
    .filter(Boolean);

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

/** How well one query token matches one catalog token, 0..1. */
function tokenScore(q: string, t: string): number {
  if (q === t) return 1;
  // Numbers must match exactly: "12" is not "almost 16".
  if (/^\d/.test(q) || /^\d/.test(t)) return 0;
  if (q.length >= 2 && t.startsWith(q)) return 0.9; // abbreviation: "van" -> "vanilla"
  if (q.length >= 4 && t.length >= 4) {
    const similarity = 1 - editDistance(q, t) / Math.max(q.length, t.length);
    if (similarity >= 0.7) return similarity * 0.9; // typo: "vanila", "carmel"
  }
  return 0;
}

export function searchVariations(variations: CatalogVariation[], query: string, limit = 6): SearchHit[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  return variations
    .map((variation) => {
      const tokens = tokenize(`${variation.itemName} ${variation.variationName} ${variation.category} ${variation.sku}`);
      const total = queryTokens.reduce((sum, q) => sum + Math.max(...tokens.map((t) => tokenScore(q, t))), 0);
      // Tiebreak: prefer the item whose own name the query covers best, so
      // "vanilla syrup" ranks Vanilla Syrup above Sugar-Free Vanilla Syrup.
      const nameTokens = tokenize(variation.itemName);
      const covered = nameTokens.filter((t) => queryTokens.some((q) => tokenScore(q, t) > 0)).length;
      return { hit: { ...variation, score: Number((total / queryTokens.length).toFixed(2)) }, coverage: covered / nameTokens.length };
    })
    .filter(({ hit }) => hit.score >= 0.3)
    .sort((a, b) => b.hit.score - a.hit.score || b.coverage - a.coverage || a.hit.sku.localeCompare(b.hit.sku))
    .slice(0, limit)
    .map(({ hit }) => hit);
}
