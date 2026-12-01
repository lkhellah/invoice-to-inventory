import { describe, expect, it } from "vitest";
import { CAFE_CATALOG } from "../seed/catalog";
import { searchVariations } from "../src/agent/search";
import { MemoryCatalog } from "../src/square/catalog";

const variations = new MemoryCatalog(CAFE_CATALOG).variations;
const top = (query: string) => searchVariations(variations, query)[0]?.sku;

describe("searchVariations", () => {
  it("finds an exact description", () => {
    expect(top("oat milk 32 oz")).toBe("MLK-OAT-32");
  });

  it("tolerates typos", () => {
    expect(top("vanila syrup 750 ml")).toBe("SYR-VAN-750");
    expect(top("hazlenut syrup")).toBe("SYR-HAZ-750");
    expect(top("carmel syrup 1 L")).toBe("SYR-CAR-1L");
  });

  it("matches prefixes used as abbreviations", () => {
    expect(top("choc croissant")).toBe("PST-CRO-CHO");
    expect(top("esp blend 5 lb")).toBe("BEAN-ESP-5LB");
  });

  it("uses size numbers to separate variations, and never fuzzy-matches numbers", () => {
    expect(top("hot cup 16 oz")).toBe("CUP-HOT-16");
    expect(top("hot cup 12 oz")).toBe("CUP-HOT-12");
  });

  it("returns every size when the query does not name one, so the agent can see the ambiguity", () => {
    const skus = searchVariations(variations, "vanilla syrup").map((h) => h.sku);
    expect(skus).toEqual(expect.arrayContaining(["SYR-VAN-750", "SYR-VAN-1L", "SYR-SFV-750"]));
  });

  it("returns nothing for a product that is not in the catalog", () => {
    expect(searchVariations(variations, "nitrile gloves")).toEqual([]);
    expect(searchVariations(variations, "")).toEqual([]);
  });

  it("looks up by SKU", () => {
    expect(top("LID-HOT-1216")).toBe("LID-HOT-1216");
  });
});
