/**
 * The cafe's catalog: the single source of truth for the Square sandbox seed
 * and for eval ground truth (evals reference variations by SKU, because Square
 * variation IDs differ between sandbox accounts).
 *
 * A variation's name states what ONE unit of stock is. "Sleeve of 50" means a
 * count of 3 is three sleeves, not 150 cups. Invoices often use other units
 * (cases, each), which is what the agent has to convert.
 */

export interface SeedVariation {
  sku: string;
  /** What one unit of stock is, e.g. "32 oz carton". */
  name: string;
  priceCents: number;
  /** Count the seed script sets, so every run starts from a known state. */
  startingStock: number;
}

export interface SeedItem {
  category: string;
  name: string;
  variations: SeedVariation[];
}

const v = (sku: string, name: string, priceCents: number, startingStock: number): SeedVariation => ({
  sku,
  name,
  priceCents,
  startingStock,
});

export const CAFE_CATALOG: SeedItem[] = [
  // Milk & dairy
  { category: "Milk & Dairy", name: "Whole Milk", variations: [v("MLK-WHL-GAL", "1 gal jug", 499, 6), v("MLK-WHL-HGL", "1/2 gal jug", 289, 4)] },
  { category: "Milk & Dairy", name: "2% Milk", variations: [v("MLK-2PC-GAL", "1 gal jug", 489, 3)] },
  { category: "Milk & Dairy", name: "Oat Milk Barista Edition", variations: [v("MLK-OAT-32", "32 oz carton", 449, 10)] },
  { category: "Milk & Dairy", name: "Almond Milk Barista Blend", variations: [v("MLK-ALM-32", "32 oz carton", 429, 5)] },
  { category: "Milk & Dairy", name: "Heavy Cream", variations: [v("CRM-HVY-QT", "1 qt carton", 599, 2)] },
  { category: "Milk & Dairy", name: "Half & Half", variations: [v("CRM-HNH-QT", "1 qt carton", 399, 4)] },

  // Coffee beans
  { category: "Coffee Beans", name: "Espresso Blend", variations: [v("BEAN-ESP-12", "12 oz bag", 1600, 8), v("BEAN-ESP-5LB", "5 lb bag", 7200, 3)] },
  { category: "Coffee Beans", name: "House Drip Blend", variations: [v("BEAN-HSE-12", "12 oz bag", 1500, 12), v("BEAN-HSE-5LB", "5 lb bag", 6800, 2)] },
  { category: "Coffee Beans", name: "Decaf Colombia", variations: [v("BEAN-DCF-12", "12 oz bag", 1650, 5), v("BEAN-DCF-5LB", "5 lb bag", 7400, 1)] },
  { category: "Coffee Beans", name: "Ethiopia Yirgacheffe Single Origin", variations: [v("BEAN-ETH-12", "12 oz bag", 1900, 6)] },

  // Syrups & sauces
  { category: "Syrups & Sauces", name: "Vanilla Syrup", variations: [v("SYR-VAN-750", "750 ml bottle", 899, 4), v("SYR-VAN-1L", "1 L bottle", 1099, 2)] },
  { category: "Syrups & Sauces", name: "Sugar-Free Vanilla Syrup", variations: [v("SYR-SFV-750", "750 ml bottle", 899, 2)] },
  { category: "Syrups & Sauces", name: "Caramel Syrup", variations: [v("SYR-CAR-750", "750 ml bottle", 899, 3), v("SYR-CAR-1L", "1 L bottle", 1099, 1)] },
  { category: "Syrups & Sauces", name: "Hazelnut Syrup", variations: [v("SYR-HAZ-750", "750 ml bottle", 899, 2)] },
  { category: "Syrups & Sauces", name: "Dark Chocolate Sauce", variations: [v("SCE-CHO-64", "64 oz jug", 1899, 2)] },

  // Cups & lids
  {
    category: "Cups & Lids",
    name: "Paper Hot Cup",
    variations: [v("CUP-HOT-08", "8 oz, sleeve of 50", 650, 6), v("CUP-HOT-12", "12 oz, sleeve of 50", 750, 10), v("CUP-HOT-16", "16 oz, sleeve of 50", 850, 8)],
  },
  {
    category: "Cups & Lids",
    name: "Clear Cold Cup",
    variations: [v("CUP-CLD-12", "12 oz, sleeve of 50", 700, 4), v("CUP-CLD-16", "16 oz, sleeve of 50", 800, 9), v("CUP-CLD-24", "24 oz, sleeve of 50", 950, 3)],
  },
  {
    category: "Cups & Lids",
    name: "Hot Cup Lid",
    variations: [v("LID-HOT-08", "Fits 8 oz, sleeve of 100", 550, 3), v("LID-HOT-1216", "Fits 12/16 oz, sleeve of 100", 600, 7)],
  },
  { category: "Cups & Lids", name: "Cold Cup Flat Lid", variations: [v("LID-CLD-FLAT", "Fits 12/16/24 oz, sleeve of 100", 600, 5)] },
  { category: "Cups & Lids", name: "Kraft Cup Sleeve", variations: [v("SLV-KRAFT", "Pack of 100", 900, 4)] },

  // Pastries
  { category: "Pastries", name: "Butter Croissant", variations: [v("PST-CRO-BTR", "Each", 375, 12)] },
  { category: "Pastries", name: "Chocolate Croissant", variations: [v("PST-CRO-CHO", "Each", 425, 8)] },
  { category: "Pastries", name: "Blueberry Muffin", variations: [v("PST-MUF-BLU", "Each", 350, 10)] },
  { category: "Pastries", name: "Banana Bread", variations: [v("PST-BAN-SLC", "Slice", 325, 8), v("PST-BAN-LOAF", "Whole loaf", 2400, 1)] },
  { category: "Pastries", name: "Chocolate Chip Cookie", variations: [v("PST-CKE-CHO", "Each", 275, 15)] },
];
