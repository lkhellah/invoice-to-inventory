import type { Square } from "square";
import type { SeedItem } from "../../seed/catalog";

/**
 * Pure functions that turn the seed catalog into Square API payloads.
 * Kept free of network calls so they can be unit tested.
 */

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Builds the objects for a catalog batch upsert.
 *
 * Square treats an object whose id starts with "#" as new. To make the seed
 * safe to re-run, anything already in the catalog (categories and items matched
 * by name, variations by SKU) is sent with its real id and version, which
 * updates it in place instead of creating a duplicate.
 */
export function buildCatalogObjects(catalog: SeedItem[], existing: Square.CatalogObject[], currency: string): Square.CatalogObject[] {
  const existingCategories = new Map<string, Square.CatalogObject.Category>();
  const existingItems = new Map<string, Square.CatalogObject.Item>();
  for (const obj of existing) {
    if (obj.type === "CATEGORY" && obj.categoryData?.name) existingCategories.set(obj.categoryData.name, obj);
    if (obj.type === "ITEM" && obj.itemData?.name) existingItems.set(obj.itemData.name, obj);
  }

  const categoryIds = new Map<string, string>();
  const categories: Square.CatalogObject[] = [...new Set(catalog.map((i) => i.category))].map((name) => {
    const found = existingCategories.get(name);
    const id = found?.id ?? `#cat-${slug(name)}`;
    categoryIds.set(name, id);
    return { type: "CATEGORY", id, version: found?.version, categoryData: { name } };
  });

  const items: Square.CatalogObject[] = catalog.map((item) => {
    const found = existingItems.get(item.name);
    const itemId = found?.id ?? `#item-${slug(item.name)}`;
    const existingBySku = new Map<string, Square.CatalogObject>();
    for (const variation of found?.itemData?.variations ?? []) {
      if (variation.type === "ITEM_VARIATION" && variation.itemVariationData?.sku) {
        existingBySku.set(variation.itemVariationData.sku, variation);
      }
    }

    const variations: Square.CatalogObject[] = item.variations.map((variation) => {
      const foundVariation = existingBySku.get(variation.sku);
      return {
        type: "ITEM_VARIATION",
        id: foundVariation?.id ?? `#var-${slug(variation.sku)}`,
        version: foundVariation?.version,
        presentAtAllLocations: true,
        itemVariationData: {
          itemId,
          name: variation.name,
          sku: variation.sku,
          pricingType: "FIXED_PRICING",
          priceMoney: { amount: BigInt(variation.priceCents), currency: currency as Square.Currency },
          trackInventory: true,
        },
      };
    });

    return {
      type: "ITEM",
      id: itemId,
      version: found?.version,
      presentAtAllLocations: true,
      itemData: {
        name: item.name,
        categories: [{ id: categoryIds.get(item.category)! }],
        variations,
      },
    };
  });

  return [...categories, ...items];
}

/** One PHYSICAL_COUNT change per variation, setting stock to its starting value. */
export function buildStartingCounts(
  catalog: SeedItem[],
  variationIdBySku: Map<string, string>,
  locationId: string,
  occurredAt: string,
): Square.InventoryChange[] {
  return catalog.flatMap((item) =>
    item.variations.map((variation) => {
      const catalogObjectId = variationIdBySku.get(variation.sku);
      if (!catalogObjectId) throw new Error(`No Square variation id for SKU ${variation.sku}`);
      return {
        type: "PHYSICAL_COUNT" as const,
        physicalCount: {
          catalogObjectId,
          locationId,
          state: "IN_STOCK" as const,
          quantity: String(variation.startingStock),
          occurredAt,
        },
      };
    }),
  );
}

/** Reads SKU -> variation id out of catalog objects returned by Square. */
export function mapVariationIdsBySku(objects: Square.CatalogObject[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const obj of objects) {
    if (obj.type !== "ITEM") continue;
    for (const variation of obj.itemData?.variations ?? []) {
      if (variation.type === "ITEM_VARIATION" && variation.id && variation.itemVariationData?.sku) {
        map.set(variation.itemVariationData.sku, variation.id);
      }
    }
  }
  return map;
}
