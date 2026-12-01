import { describe, expect, it } from "vitest";
import type { Square } from "square";
import { SquareEnvironment } from "square";
import { CAFE_CATALOG } from "../seed/catalog";
import { createSandboxClient } from "../src/square/client";
import { buildCatalogObjects, buildStartingCounts, mapVariationIdsBySku } from "../src/square/seed-builder";

const allVariations = CAFE_CATALOG.flatMap((item) => item.variations);

describe("seed catalog", () => {
  it("has unique SKUs, since evals key on them", () => {
    const skus = allVariations.map((v) => v.sku);
    expect(new Set(skus).size).toBe(skus.length);
  });

  it("has unique item names, since the seed matches existing items by name", () => {
    const names = CAFE_CATALOG.map((i) => i.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("covers the five categories and includes items with size variations", () => {
    expect(new Set(CAFE_CATALOG.map((i) => i.category))).toEqual(
      new Set(["Milk & Dairy", "Coffee Beans", "Syrups & Sauces", "Cups & Lids", "Pastries"]),
    );
    expect(CAFE_CATALOG.filter((i) => i.variations.length > 1).length).toBeGreaterThanOrEqual(5);
  });

  it("has non-negative whole-number stock and positive prices", () => {
    for (const v of allVariations) {
      expect(Number.isInteger(v.startingStock) && v.startingStock >= 0).toBe(true);
      expect(v.priceCents).toBeGreaterThan(0);
    }
  });
});

describe("buildCatalogObjects", () => {
  it("creates every object with a temporary # id on a fresh catalog", () => {
    const objects = buildCatalogObjects(CAFE_CATALOG, [], "USD");
    const items = objects.filter((o) => o.type === "ITEM");
    expect(items).toHaveLength(CAFE_CATALOG.length);
    expect(objects.every((o) => o.id?.startsWith("#"))).toBe(true);
  });

  it("tracks inventory and links each variation to its parent item", () => {
    for (const obj of buildCatalogObjects(CAFE_CATALOG, [], "USD")) {
      if (obj.type !== "ITEM") continue;
      for (const variation of obj.itemData?.variations ?? []) {
        if (variation.type !== "ITEM_VARIATION") throw new Error("expected a variation");
        expect(variation.itemVariationData?.trackInventory).toBe(true);
        expect(variation.itemVariationData?.itemId).toBe(obj.id);
      }
    }
  });

  it("reuses ids and versions for objects already in Square, so re-running does not duplicate", () => {
    const existing: Square.CatalogObject[] = [
      { type: "CATEGORY", id: "CAT1", version: 7n, categoryData: { name: "Milk & Dairy" } },
      {
        type: "ITEM",
        id: "ITEM1",
        version: 8n,
        itemData: {
          name: "Whole Milk",
          variations: [{ type: "ITEM_VARIATION", id: "VAR1", version: 9n, itemVariationData: { sku: "MLK-WHL-GAL" } }],
        },
      },
    ];
    const objects = buildCatalogObjects(CAFE_CATALOG, existing, "USD");

    const category = objects.find((o) => o.type === "CATEGORY" && o.categoryData?.name === "Milk & Dairy");
    expect(category).toMatchObject({ id: "CAT1", version: 7n });

    const item = objects.find((o) => o.type === "ITEM" && o.itemData?.name === "Whole Milk");
    if (item?.type !== "ITEM") throw new Error("Whole Milk not found");
    expect(item).toMatchObject({ id: "ITEM1", version: 8n });
    expect(item.itemData?.categories).toEqual([{ id: "CAT1" }]);

    const [gallon, halfGallon] = item.itemData?.variations ?? [];
    expect(gallon).toMatchObject({ id: "VAR1", version: 9n });
    // A variation that is new to an existing item still gets a temporary id.
    expect(halfGallon?.id).toBe("#var-mlk-whl-hgl");
  });
});

describe("buildStartingCounts", () => {
  const ids = new Map(allVariations.map((v) => [v.sku, `ID-${v.sku}`]));

  it("emits one physical count per variation with the starting stock", () => {
    const changes = buildStartingCounts(CAFE_CATALOG, ids, "LOC1", "2026-01-01T00:00:00Z");
    expect(changes).toHaveLength(allVariations.length);
    const oat = changes.find((c) => c.physicalCount?.catalogObjectId === "ID-MLK-OAT-32");
    expect(oat).toMatchObject({ type: "PHYSICAL_COUNT", physicalCount: { quantity: "10", locationId: "LOC1", state: "IN_STOCK" } });
  });

  it("fails loudly if Square did not return an id for a SKU", () => {
    expect(() => buildStartingCounts(CAFE_CATALOG, new Map(), "LOC1", "2026-01-01T00:00:00Z")).toThrow(/No Square variation id/);
  });
});

describe("mapVariationIdsBySku", () => {
  it("reads SKU to id from upserted items", () => {
    const map = mapVariationIdsBySku([
      { type: "ITEM", id: "I", itemData: { variations: [{ type: "ITEM_VARIATION", id: "V", itemVariationData: { sku: "S" } }] } },
    ]);
    expect(map.get("S")).toBe("V");
  });
});

describe("createSandboxClient", () => {
  it("refuses to start without a token", () => {
    expect(() => createSandboxClient("")).toThrow(/SQUARE_SANDBOX_ACCESS_TOKEN/);
  });

  it("only knows the sandbox host", () => {
    expect(SquareEnvironment.Sandbox).toBe("https://connect.squareupsandbox.com");
  });
});
