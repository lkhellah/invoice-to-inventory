import { SquareError, type Square, type SquareClient } from "square";
import type { SeedItem } from "../../seed/catalog";
import type { CatalogPort, CatalogVariation, StockChange } from "../types";

/** CatalogPort backed by the Square sandbox. */
export class SquareCatalog implements CatalogPort {
  private cache: { at: number; variations: CatalogVariation[] } | null = null;

  constructor(
    private client: SquareClient,
    private locationId: string,
    /** The catalog changes rarely; one agent run makes many searches. */
    private cacheMs = 60_000,
  ) {}

  async listVariations(): Promise<CatalogVariation[]> {
    if (this.cache && Date.now() - this.cache.at < this.cacheMs) return this.cache.variations;

    const categoryNames = new Map<string, string>();
    const items = [];
    for await (const obj of await this.client.catalog.list({ types: "ITEM,CATEGORY" })) {
      if (obj.type === "CATEGORY" && obj.id) categoryNames.set(obj.id, obj.categoryData?.name ?? "");
      if (obj.type === "ITEM") items.push(obj);
    }

    const variations: CatalogVariation[] = [];
    for (const item of items) {
      const categoryId = item.itemData?.categories?.[0]?.id ?? "";
      for (const variation of item.itemData?.variations ?? []) {
        if (variation.type !== "ITEM_VARIATION" || !variation.id) continue;
        variations.push({
          variationId: variation.id,
          itemName: item.itemData?.name ?? "",
          variationName: variation.itemVariationData?.name ?? "",
          sku: variation.itemVariationData?.sku ?? "",
          category: categoryNames.get(categoryId) ?? "",
        });
      }
    }
    this.cache = { at: Date.now(), variations };
    return variations;
  }

  async getCounts(variationIds: string[]): Promise<Record<string, number>> {
    const counts: Record<string, number> = Object.fromEntries(variationIds.map((id) => [id, 0]));
    if (variationIds.length === 0) return counts;
    const page = await this.client.inventory.batchGetCounts({
      catalogObjectIds: variationIds,
      locationIds: [this.locationId],
      states: ["IN_STOCK"],
    });
    for await (const count of page) {
      if (count.catalogObjectId) counts[count.catalogObjectId] = Number(count.quantity ?? 0);
    }
    return counts;
  }

  /**
   * The only method in the app that changes Square. Sends relative adjustments
   * (received stock: NONE -> IN_STOCK), so a sale that happened between the
   * proposal and the approval is not overwritten.
   */
  async addStock(changes: StockChange[], idempotencyKey: string): Promise<void> {
    const occurredAt = new Date().toISOString();
    // Annotated return type so a mistyped field name fails the typecheck.
    const toChange = (change: StockChange): Square.InventoryChange => ({
      type: "ADJUSTMENT",
      adjustment: {
        catalogObjectId: change.variationId,
        fromState: "NONE",
        toState: "IN_STOCK",
        fromLocationId: this.locationId,
        toLocationId: this.locationId,
        quantity: String(change.quantity),
        referenceId: change.referenceId,
        occurredAt,
      },
    });
    try {
      const response = await this.client.inventory.batchCreateChanges({ idempotencyKey, changes: changes.map(toChange) });
      if (response.errors?.length) throw new Error(response.errors.map((e) => e.detail ?? e.code).join("; "));
    } catch (err) {
      if (err instanceof SquareError) throw new Error(`Square ${err.statusCode}: ${err.errors.map((e) => e.detail ?? e.code).join("; ") || err.message}`);
      throw err;
    }
  }
}

/**
 * In-memory CatalogPort built from the seed file. Used by tests, and by evals
 * run with --catalog=seed so results do not depend on any one sandbox account.
 */
export class MemoryCatalog implements CatalogPort {
  readonly variations: CatalogVariation[];
  readonly counts: Record<string, number> = {};
  readonly appliedKeys = new Set<string>();
  /** Set to make the next addStock call fail, to test error handling. */
  failNextAddStock: string | null = null;

  constructor(catalog: SeedItem[]) {
    this.variations = catalog.flatMap((item) =>
      item.variations.map((v) => ({ variationId: `VAR-${v.sku}`, itemName: item.name, variationName: v.name, sku: v.sku, category: item.category })),
    );
    for (const item of catalog) for (const v of item.variations) this.counts[`VAR-${v.sku}`] = v.startingStock;
  }

  async listVariations() {
    return this.variations;
  }

  async getCounts(variationIds: string[]) {
    return Object.fromEntries(variationIds.map((id) => [id, this.counts[id] ?? 0]));
  }

  async addStock(changes: StockChange[], idempotencyKey: string) {
    if (this.failNextAddStock) {
      const message = this.failNextAddStock;
      this.failNextAddStock = null;
      throw new Error(message);
    }
    if (this.appliedKeys.has(idempotencyKey)) return; // same behaviour as Square's idempotency
    this.appliedKeys.add(idempotencyKey);
    for (const change of changes) this.counts[change.variationId] = (this.counts[change.variationId] ?? 0) + change.quantity;
  }
}
