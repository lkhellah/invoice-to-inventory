/** One sellable/stockable variation in the Square catalog. */
export interface CatalogVariation {
  variationId: string;
  itemName: string;
  /** States what one unit of stock is, e.g. "12 oz, sleeve of 50". */
  variationName: string;
  sku: string;
  category: string;
}

export interface StockChange {
  variationId: string;
  /** Units of stock to add (always positive: this app only receives stock). */
  quantity: number;
  /** Stored on the Square adjustment so it can be traced back to our row. */
  referenceId: string;
}

/**
 * Everything the app needs from Square. The agent's tools only ever call the
 * two read methods; addStock is called from the approval path alone.
 */
export interface CatalogPort {
  listVariations(): Promise<CatalogVariation[]>;
  getCounts(variationIds: string[]): Promise<Record<string, number>>;
  addStock(changes: StockChange[], idempotencyKey: string): Promise<void>;
}

export type FlagCategory = "not_in_catalog" | "ambiguous" | "low_confidence" | "duplicate" | "not_received" | "other";

export const FLAG_CATEGORIES: FlagCategory[] = ["not_in_catalog", "ambiguous", "low_confidence", "duplicate", "not_received", "other"];

export type AdjustmentStatus = "pending" | "approved" | "rejected" | "applying" | "applied";

/** Proposals below this confidence are stored as flags, never as adjustments. */
export const CONFIDENCE_THRESHOLD = 0.8;
