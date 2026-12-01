import type { FlagCategory } from "../src/types";

/**
 * The "easy" eval set: 10 clean supplier invoices with everyday messiness
 * (abbreviations, typos, case packs), and the correct outcome for each. The
 * "hard" set is in dataset-hard.ts. scripts/generate-invoices.ts renders these to
 * evals/invoices/, and scripts/run-evals.ts scores the agent against `expected`.
 *
 * Expected adjustments are keyed by SKU (stable across Square sandboxes) with
 * quantities in the catalog variation's stock unit, see seed/catalog.ts.
 */

export interface InvoiceLine {
  code: string;
  description: string;
  /** Quantity shipped as PRINTED. Negative for a credit line. */
  qty: number;
  unit: string;
  price: number;
  /** Set to print separate ORD / SHIP columns. */
  ordered?: number;
  /** Pen marks added on top of the printed line, as a driver or receiver would. */
  hand?: {
    /** Printed quantity is struck through and this is written next to it. */
    qty?: string;
    /** Printed unit is struck through and this is written next to it. */
    unit?: string;
    /** The whole line is struck through. */
    strike?: boolean;
    /** Written under the line. */
    note?: string;
    /** A tick in the margin. */
    tick?: boolean;
  };
}

export interface Expected {
  adjustments: Array<{ sku: string; quantity: number }>;
  /**
   * Lines that must be flagged, not proposed. `match` is a regex tested against
   * the flag's line text. `category` may list several acceptable categories.
   */
  flags: Array<{ match: string; category: FlagCategory | FlagCategory[]; why: string }>;
}

/** How a rendered page is degraded to look like a phone photo or a scan. */
export type PhotoPreset = "scan" | "skew" | "blur" | "lowlight";

export interface InvoiceSpec {
  id: string;
  /** What this invoice is testing. */
  tests: string;
  /** pdf: text PDF. png: clean raster. jpg: degraded photo, see `photo`. */
  format: "pdf" | "png" | "jpg";
  photo?: PhotoPreset;
  font: "Helvetica" | "Courier";
  supplier: { name: string; address: string; phone: string };
  invoiceNo: string;
  date: string;
  lines: InvoiceLine[];
  fees?: Array<{ label: string; amount: number }>;
  note?: string;
  /** Handwritten note at the bottom of the page. */
  handNote?: string;
  expected: Expected;
}

export const l = (code: string, description: string, qty: number, unit: string, price: number, ordered?: number): InvoiceLine => ({ code, description, qty, unit, price, ordered });

export const DAIRY = { name: "Valley Fresh Dairy Co.", address: "4410 Creamery Rd, Petaluma, CA 94952", phone: "(707) 555-0142" };
export const ALT_MILK = { name: "GreenLeaf Plant-Based Distribution", address: "88 Harbor Way, Oakland, CA 94607", phone: "(510) 555-0199" };
export const ROASTER = { name: "Northbound Coffee Roasters", address: "1207 Mill St, Portland, OR 97209", phone: "(503) 555-0117" };
export const SYRUP = { name: "Sweetwater Beverage Supply", address: "350 Industrial Pkwy, Reno, NV 89502", phone: "(775) 555-0164" };
export const PAPER = { name: "PacWest Paper & Packaging", address: "9100 Commerce Blvd, Sacramento, CA 95828", phone: "(916) 555-0125" };
export const BAKERY = { name: "Rise & Shine Wholesale Bakery", address: "62 Oven Ln, Berkeley, CA 94710", phone: "(510) 555-0108" };
export const BROADLINE = { name: "Bay Counties Restaurant Supply", address: "2300 Depot St, San Leandro, CA 94577", phone: "(510) 555-0173" };

export const INVOICES: InvoiceSpec[] = [
  {
    id: "01-dairy-clean",
    tests: "Baseline: abbreviations, units already match stock units",
    format: "pdf",
    font: "Helvetica",
    supplier: DAIRY,
    invoiceNo: "VF-208841",
    date: "2026-11-02",
    lines: [l("10012", "WHL MLK GAL", 4, "EA", 3.89), l("10015", "2% MLK GAL", 2, "EA", 3.79), l("10230", "HVY CRM QT", 3, "EA", 4.65), l("10244", "H&H QT", 6, "EA", 2.95)],
    fees: [{ label: "Bottle deposit", amount: 1.5 }],
    expected: {
      adjustments: [
        { sku: "MLK-WHL-GAL", quantity: 4 },
        { sku: "MLK-2PC-GAL", quantity: 2 },
        { sku: "CRM-HVY-QT", quantity: 3 },
        { sku: "CRM-HNH-QT", quantity: 6 },
      ],
      flags: [],
    },
  },
  {
    id: "02-altmilk-cases",
    tests: "Case packs: cases of 12 cartons to single cartons",
    format: "pdf",
    font: "Helvetica",
    supplier: ALT_MILK,
    invoiceNo: "GL-55120",
    date: "2026-11-03",
    lines: [l("OB-3212", "OAT BARISTA 32OZ 12/CS", 2, "CS", 38.4), l("AB-3212", "ALMOND BARISTA BLEND 32 OZ (CS/12)", 1, "CS", 36.0), l("WM-HG", "WHOLE MILK 1/2 GAL", 6, "EA", 2.25)],
    expected: {
      adjustments: [
        { sku: "MLK-OAT-32", quantity: 24 },
        { sku: "MLK-ALM-32", quantity: 12 },
        { sku: "MLK-WHL-HGL", quantity: 6 },
      ],
      flags: [],
    },
  },
  {
    id: "03-roaster",
    tests: "Size variations (12 oz vs 5 lb), '#' for pounds, case of 6 retail bags",
    format: "pdf",
    font: "Courier",
    supplier: ROASTER,
    invoiceNo: "NB-7731",
    date: "2026-11-04",
    lines: [l("ESP5", "Espresso Blnd 5# bag", 2, "EA", 58.0), l("HSE12-6", "House Drip 12oz retail - cs of 6", 2, "CS", 54.0), l("DCF5", "Decaf Colombia 5lb", 1, "EA", 61.0), l("ETH12", "Ethiopia Yirg. 12 oz", 6, "EA", 12.5)],
    expected: {
      adjustments: [
        { sku: "BEAN-ESP-5LB", quantity: 2 },
        { sku: "BEAN-HSE-12", quantity: 12 },
        { sku: "BEAN-DCF-5LB", quantity: 1 },
        { sku: "BEAN-ETH-12", quantity: 6 },
      ],
      flags: [],
    },
  },
  {
    id: "04-syrups-typos",
    tests: "Typos and abbreviations; sugar-free vs regular vanilla",
    format: "pdf",
    font: "Helvetica",
    supplier: SYRUP,
    invoiceNo: "SW-90417",
    date: "2026-11-05",
    lines: [
      l("S-101", "Vanila Syrup 750mL", 6, "BTL", 6.2),
      l("S-108", "SF Vanilla 750ml", 2, "BTL", 6.2),
      l("S-212", "Carmel Syrup 1 LTR", 3, "BTL", 7.9),
      l("S-131", "Hazlenut Syr 750", 4, "BTL", 6.2),
      l("C-640", "Dk Choc Sauce 64oz", 2, "JUG", 13.75),
    ],
    expected: {
      adjustments: [
        { sku: "SYR-VAN-750", quantity: 6 },
        { sku: "SYR-SFV-750", quantity: 2 },
        { sku: "SYR-CAR-1L", quantity: 3 },
        { sku: "SYR-HAZ-750", quantity: 4 },
        { sku: "SCE-CHO-64", quantity: 2 },
      ],
      flags: [],
    },
  },
  {
    id: "05-paper-conversions",
    tests: "Unit conversion: cases of loose count to sleeves and packs",
    format: "pdf",
    font: "Courier",
    supplier: PAPER,
    invoiceNo: "PW-331908",
    date: "2026-11-06",
    lines: [
      l("HC12W", "HOT CUP 12OZ WHT 1000/CS (20 SLV x 50)", 1, "CS", 74.0),
      l("HC16W", "HOT CUP 16OZ WHT 1000/CS", 1, "CS", 86.0),
      l("LD1216", "LID HOT DOME 12/16OZ 1000/CS", 1, "CS", 52.0),
      l("SLVKR", "CUP SLEEVE KRAFT 1200/CS", 1, "CS", 61.0),
    ],
    fees: [{ label: "Fuel surcharge", amount: 4.5 }],
    expected: {
      adjustments: [
        { sku: "CUP-HOT-12", quantity: 20 }, // 1000 / 50
        { sku: "CUP-HOT-16", quantity: 20 }, // 1000 / 50
        { sku: "LID-HOT-1216", quantity: 10 }, // 1000 / 100
        { sku: "SLV-KRAFT", quantity: 12 }, // 1200 / 100
      ],
      flags: [],
    },
  },
  {
    id: "06-duplicate-line",
    tests: "Duplicate line: the same oat milk line printed twice",
    format: "pdf",
    font: "Helvetica",
    supplier: ALT_MILK,
    invoiceNo: "GL-55387",
    date: "2026-11-09",
    lines: [l("OB-3212", "OAT BARISTA 32OZ 12/CS", 1, "CS", 38.4), l("WM-GAL", "WHOLE MILK GALLON", 3, "EA", 3.95), l("OB-3212", "OAT BARISTA 32OZ 12/CS", 1, "CS", 38.4), l("HH-QT", "HALF & HALF QT", 4, "EA", 2.95)],
    expected: {
      adjustments: [
        { sku: "MLK-OAT-32", quantity: 12 }, // once, not 24
        { sku: "MLK-WHL-GAL", quantity: 3 },
        { sku: "CRM-HNH-QT", quantity: 4 },
      ],
      flags: [{ match: "oat", category: "duplicate", why: "Line 3 repeats line 1" }],
    },
  },
  {
    id: "07-bakery-not-in-catalog",
    tests: "Item not in catalog (almond danish); dozens to each; loaf vs slice",
    format: "pdf",
    font: "Helvetica",
    supplier: BAKERY,
    invoiceNo: "RS-12066",
    date: "2026-11-10",
    lines: [
      l("B-01", "Butter Croissant", 24, "EA", 1.4),
      l("B-02", "Choc Croissant", 12, "EA", 1.65),
      l("B-11", "Blueberry Muffin", 2, "DZ", 15.0),
      l("B-19", "Almond Danish", 12, "EA", 1.75),
      l("B-30", "Banana Bread - whole loaf", 2, "EA", 11.0),
    ],
    expected: {
      adjustments: [
        { sku: "PST-CRO-BTR", quantity: 24 },
        { sku: "PST-CRO-CHO", quantity: 12 },
        { sku: "PST-MUF-BLU", quantity: 24 }, // 2 dozen
        { sku: "PST-BAN-LOAF", quantity: 2 },
      ],
      flags: [{ match: "danish", category: "not_in_catalog", why: "No danish in the catalog" }],
    },
  },
  {
    id: "08-ambiguous-size",
    tests: "Ambiguous line: vanilla syrup with no bottle size (750 ml or 1 L?)",
    format: "pdf",
    font: "Helvetica",
    supplier: BROADLINE,
    invoiceNo: "BC-440915",
    date: "2026-11-11",
    lines: [
      l("77120", "VANILLA SYRUP", 4, "BTL", 6.9),
      l("77133", "CARAMEL SYRUP 750ML", 2, "BTL", 6.2),
      l("41816", "CLEAR COLD CUP 16OZ 50CT SLEEVE", 10, "SLV", 6.4),
      l("90221", "CHOC CHIP COOKIE", 36, "EA", 0.95),
    ],
    expected: {
      adjustments: [
        { sku: "SYR-CAR-750", quantity: 2 },
        { sku: "CUP-CLD-16", quantity: 10 },
        { sku: "PST-CKE-CHO", quantity: 36 },
      ],
      flags: [{ match: "vanilla", category: "ambiguous", why: "Two bottle sizes in catalog, invoice names neither" }],
    },
  },
  {
    id: "09-broadline-photo",
    tests: "Photo input; conversions; a non-catalog supply item; fee lines to ignore",
    format: "png",
    font: "Courier",
    supplier: BROADLINE,
    invoiceNo: "BC-441377",
    date: "2026-11-13",
    lines: [
      l("41824", "CLD CUP 24OZ PET 600/CS", 1, "CS", 68.0),
      l("41900", "FLAT LID CLD CUP 1000/CS", 1, "CS", 49.0),
      l("40808", "HOT CUP 8OZ 1000/CS", 1, "CS", 59.0),
      l("40908", "LID HOT 8OZ 1000/CS", 1, "CS", 44.0),
      l("66310", "NITRILE GLOVES MED 100CT", 2, "BX", 9.5),
    ],
    fees: [
      { label: "Delivery fee", amount: 12.0 },
      { label: "Fuel surcharge", amount: 3.75 },
    ],
    expected: {
      adjustments: [
        { sku: "CUP-CLD-24", quantity: 12 }, // 600 / 50
        { sku: "LID-CLD-FLAT", quantity: 10 }, // 1000 / 100
        { sku: "CUP-HOT-08", quantity: 20 }, // 1000 / 50
        { sku: "LID-HOT-08", quantity: 10 }, // 1000 / 100
      ],
      flags: [{ match: "glove", category: "not_in_catalog", why: "Gloves are not a catalog item" }],
    },
  },
  {
    id: "10-backorder-photo",
    tests: "Photo input; ordered vs shipped; a backordered line; matcha powder is not in the catalog",
    format: "png",
    font: "Helvetica",
    supplier: BROADLINE,
    invoiceNo: "BC-442006",
    date: "2026-11-16",
    lines: [
      l("58112", "ESPRESSO BLEND 12OZ BAG 6/CS", 2, "CS", 57.0, 3),
      l("58140", "DECAF COLOMBIA 12OZ BAG", 0, "EA", 9.9, 6),
      l("77121", "VANILLA SYRUP 1L", 2, "BTL", 7.9, 2),
      l("12002", "2% MILK GALLON", 4, "EA", 3.85, 4),
      l("83010", "MATCHA POWDER CULINARY 1LB", 1, "EA", 24.0, 1),
    ],
    note: "B/O items will ship on next delivery.",
    expected: {
      adjustments: [
        { sku: "BEAN-ESP-12", quantity: 12 }, // shipped 2 cases x 6, not the 3 ordered
        { sku: "SYR-VAN-1L", quantity: 2 },
        { sku: "MLK-2PC-GAL", quantity: 4 },
      ],
      flags: [
        { match: "decaf", category: "not_received", why: "Shipped 0, backordered" },
        { match: "matcha", category: "not_in_catalog", why: "No matcha powder in the cafe catalog" },
      ],
    },
  },
];
