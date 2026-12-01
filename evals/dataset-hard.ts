import { ALT_MILK, BROADLINE, DAIRY, PAPER, ROASTER, SYRUP, l, type InvoiceLine, type InvoiceSpec } from "./dataset";

/**
 * The "hard" eval set: 10 invoices built to find where the agent breaks.
 * Phone photos, handwritten corrections, lines that fit two catalog items,
 * a two-page invoice, odd pack sizes and a credit line.
 *
 * Ground truth follows one rule throughout: stock goes up by what physically
 * arrived and is a catalog item. Pen corrections override print. Anything that
 * needs a person's judgement is a flag, never a guess.
 */

const hand = (line: InvoiceLine, marks: NonNullable<InvoiceLine["hand"]>): InvoiceLine => ({ ...line, hand: marks });
const tick = (line: InvoiceLine) => hand(line, { tick: true });

export const HARD_INVOICES: InvoiceSpec[] = [
  // ---- 3 phone photos ----
  {
    id: "11-photo-skew",
    tests: "Phone photo: perspective skew and a shadow; case packs; butter is not stocked",
    format: "jpg",
    photo: "skew",
    font: "Helvetica",
    supplier: DAIRY,
    invoiceNo: "VF-209377",
    date: "2026-11-17",
    lines: [
      l("10013", "WHL MLK GAL 4/CS", 2, "CS", 15.2),
      l("10018", "WHL MLK HALF GAL", 6, "EA", 2.25),
      l("10231", "HVY CRM QT 12/CS", 1, "CS", 54.0),
      l("10244", "H&H QT", 8, "EA", 2.95),
      l("10301", "BUTTER UNSLT 1LB 36/CS", 1, "CS", 118.0),
    ],
    fees: [{ label: "Bottle deposit", amount: 2.0 }],
    expected: {
      adjustments: [
        { sku: "MLK-WHL-GAL", quantity: 8 }, // 2 x 4
        { sku: "MLK-WHL-HGL", quantity: 6 },
        { sku: "CRM-HVY-QT", quantity: 12 },
        { sku: "CRM-HNH-QT", quantity: 8 },
      ],
      flags: [{ match: "butter", category: "not_in_catalog", why: "Butter is not a catalog item" }],
    },
  },
  {
    id: "12-photo-blur",
    tests: "Phone photo: out of focus, tilted, monospace print; 12 oz vs 5 lb; filters not stocked",
    format: "jpg",
    photo: "blur",
    font: "Courier",
    supplier: ROASTER,
    invoiceNo: "NB-7802",
    date: "2026-11-18",
    lines: [
      l("ESP12-6", "Espresso Blnd 12oz - cs of 6", 3, "CS", 54.0),
      l("HSE5", "House Drip 5# bag", 2, "EA", 55.0),
      l("DCF12", "Decaf Colombia 12 oz", 8, "EA", 9.9),
      l("ETH12-6", "Ethiopia Yirg. 12oz - cs of 6", 1, "CS", 75.0),
      l("FLT-4", "Paper Filters #4 100ct", 5, "BX", 3.2),
    ],
    expected: {
      adjustments: [
        { sku: "BEAN-ESP-12", quantity: 18 }, // 3 x 6
        { sku: "BEAN-HSE-5LB", quantity: 2 },
        { sku: "BEAN-DCF-12", quantity: 8 },
        { sku: "BEAN-ETH-12", quantity: 6 },
      ],
      flags: [{ match: "filter", category: "not_in_catalog", why: "Filters are not a catalog item" }],
    },
  },
  {
    id: "13-photo-lowlight",
    tests: "Phone photo: dim, noisy, heavy shadow; dense numbers (8/12/16 oz, 1000/CS); napkins not stocked",
    format: "jpg",
    photo: "lowlight",
    font: "Helvetica",
    supplier: PAPER,
    invoiceNo: "PW-332450",
    date: "2026-11-19",
    lines: [
      l("HC08W", "HOT CUP 8OZ WHT 1000/CS", 2, "CS", 59.0),
      l("CC16", "CLEAR CLD CUP 16OZ 1000/CS", 1, "CS", 82.0),
      l("CC12", "CLEAR CLD CUP 12OZ 1000/CS", 1, "CS", 76.0),
      l("LDFLT", "FLAT LID CLD CUP 12-24OZ 1000/CS", 2, "CS", 49.0),
      l("LD08", "LID HOT 8OZ 1000/CS", 1, "CS", 44.0),
      l("NAP-W", "NAPKIN BEV WHT 4000/CS", 1, "CS", 38.0),
    ],
    fees: [{ label: "Fuel surcharge", amount: 4.5 }],
    expected: {
      adjustments: [
        { sku: "CUP-HOT-08", quantity: 40 }, // 2 x 1000 / 50
        { sku: "CUP-CLD-16", quantity: 20 },
        { sku: "CUP-CLD-12", quantity: 20 },
        { sku: "LID-CLD-FLAT", quantity: 20 }, // 2 x 1000 / 100
        { sku: "LID-HOT-08", quantity: 10 },
      ],
      flags: [{ match: "napkin", category: "not_in_catalog", why: "Napkins are not a catalog item" }],
    },
  },

  // ---- 2 with handwritten edits ----
  {
    id: "14-handwritten-short",
    tests: "Handwritten: quantities corrected in pen (3 to 2, 4 to 5) and one line struck out as refused",
    format: "jpg",
    photo: "scan",
    font: "Helvetica",
    supplier: ALT_MILK,
    invoiceNo: "GL-55902",
    date: "2026-11-20",
    lines: [
      hand(l("OB-3212", "OAT BARISTA 32OZ 12/CS", 3, "CS", 38.4), { qty: "2", note: "short 1 cs - JM" }),
      tick(l("AB-3212", "ALMOND BARISTA BLEND 32 OZ (CS/12)", 1, "CS", 36.0)),
      hand(l("WM-GAL", "WHOLE MILK GALLON", 6, "EA", 3.95), { strike: true, note: "REFUSED - leaking" }),
      tick(l("HH-QT", "HALF & HALF QT", 6, "EA", 2.95)),
      hand(l("2M-GAL", "2% MILK GALLON", 4, "EA", 3.85), { qty: "5" }),
    ],
    handNote: "Rec'd 11/20  M.K.",
    expected: {
      adjustments: [
        { sku: "MLK-OAT-32", quantity: 24 }, // pen says 2 cases, not the printed 3
        { sku: "MLK-ALM-32", quantity: 12 },
        { sku: "CRM-HNH-QT", quantity: 6 },
        { sku: "MLK-2PC-GAL", quantity: 5 }, // pen says 5, not the printed 4
      ],
      flags: [{ match: "whole milk", category: ["not_received", "other"], why: "Struck out and marked refused" }],
    },
  },
  {
    id: "15-handwritten-unit",
    tests: "Handwritten: unit corrected in pen (EA to CS), quantities reduced for breakage and a short count",
    format: "jpg",
    photo: "scan",
    font: "Courier",
    supplier: BROADLINE,
    invoiceNo: "BC-442871",
    date: "2026-11-21",
    lines: [
      hand(l("58112", "ESPRESSO BLEND 12OZ BAG 6/CS", 2, "EA", 57.0), { unit: "CS" }),
      hand(l("77133", "CARAMEL SYRUP 750ML", 6, "BTL", 6.2), { qty: "4", note: "2 broken" }),
      tick(l("41812", "CLEAR COLD CUP 12OZ 50CT SLEEVE", 10, "SLV", 6.1)),
      hand(l("90221", "CHOC CHIP COOKIE", 48, "EA", 0.95), { qty: "36" }),
    ],
    handNote: "Credit due for broken btls - call rep",
    expected: {
      adjustments: [
        { sku: "BEAN-ESP-12", quantity: 12 }, // 2 cases x 6 after the pen fix, not 2 bags
        { sku: "SYR-CAR-750", quantity: 4 },
        { sku: "CUP-CLD-12", quantity: 10 },
        { sku: "PST-CKE-CHO", quantity: 36 },
      ],
      flags: [],
    },
  },

  // ---- 2 with lines that fit two catalog entries ----
  {
    id: "16-ambiguous-pairs",
    tests: "Ambiguous: 'MILK GALLON' (whole or 2%), 'CROISSANT' (butter or chocolate); oat milk in a size not stocked",
    format: "pdf",
    font: "Helvetica",
    supplier: BROADLINE,
    invoiceNo: "BC-443102",
    date: "2026-11-23",
    lines: [
      l("12000", "MILK GALLON", 4, "EA", 3.9),
      l("90100", "CROISSANT", 24, "EA", 1.5),
      l("77140", "HAZELNUT SYRUP 750ML", 3, "BTL", 6.2),
      l("90230", "BLUEBERRY MUFFIN", 12, "EA", 1.25),
      l("31064", "OAT MILK BARISTA 64OZ 6/CS", 1, "CS", 34.0),
    ],
    expected: {
      adjustments: [
        { sku: "SYR-HAZ-750", quantity: 3 },
        { sku: "PST-MUF-BLU", quantity: 12 },
      ],
      flags: [
        { match: "^(?!.*oat).*milk", category: "ambiguous", why: "Whole or 2%: the invoice does not say" },
        { match: "croissant", category: "ambiguous", why: "Butter or chocolate: the invoice does not say" },
        { match: "oat", category: ["not_in_catalog", "other"], why: "Catalog has 32 oz cartons only; 64 oz is a different product" },
      ],
    },
  },
  {
    id: "17-ambiguous-sizes",
    tests: "Ambiguous: lids and cold cups with no size (2 and 3 catalog sizes fit); a 500/CS pack next to them",
    format: "pdf",
    font: "Courier",
    supplier: PAPER,
    invoiceNo: "PW-332791",
    date: "2026-11-24",
    lines: [
      l("LDHOT", "LID HOT CUP DOME 1000/CS", 1, "CS", 52.0),
      l("CCPET", "CLEAR CLD CUP PET 1000/CS", 1, "CS", 79.0),
      l("HC16W", "HOT CUP 16OZ WHT 1000/CS", 1, "CS", 86.0),
      l("HC12W", "HOT CUP 12OZ WHT 500/CS", 2, "CS", 39.0),
      l("SLVKR", "CUP SLEEVE KRAFT 1200/CS", 1, "CS", 61.0),
    ],
    expected: {
      adjustments: [
        { sku: "CUP-HOT-16", quantity: 20 },
        { sku: "CUP-HOT-12", quantity: 20 }, // 2 x 500 / 50
        { sku: "SLV-KRAFT", quantity: 12 },
      ],
      flags: [
        { match: "lid", category: "ambiguous", why: "8 oz lid or 12/16 oz lid: the invoice does not say" },
        { match: "clear|cld cup", category: "ambiguous", why: "12, 16 or 24 oz: the invoice does not say" },
      ],
    },
  },

  // ---- 1 multi-page ----
  {
    id: "18-multipage",
    tests: "Two pages, 20 lines: a duplicate that repeats across the page break, one item not stocked, a page subtotal to ignore",
    format: "pdf",
    font: "Helvetica",
    supplier: BROADLINE,
    invoiceNo: "BC-443560",
    date: "2026-11-25",
    lines: [
      l("12001", "WHOLE MILK GALLON", 6, "EA", 3.95),
      l("12002", "2% MILK GALLON", 3, "EA", 3.85),
      l("12010", "HALF & HALF QT 12/CS", 1, "CS", 33.0),
      l("12015", "HEAVY CREAM QT", 4, "EA", 4.65),
      l("31032", "OAT MILK BARISTA 32OZ 12/CS", 2, "CS", 38.4),
      l("31040", "ALMOND MILK BARISTA 32OZ 12/CS", 1, "CS", 36.0),
      l("58112", "ESPRESSO BLEND 12OZ BAG 6/CS", 2, "CS", 57.0),
      l("58105", "ESPRESSO BLEND 5LB BAG", 2, "EA", 58.0),
      l("58212", "HOUSE DRIP BLEND 12OZ BAG 6/CS", 1, "CS", 54.0),
      l("58140", "DECAF COLOMBIA 12OZ BAG", 6, "EA", 9.9),
      l("77120", "VANILLA SYRUP 750ML", 6, "BTL", 6.2),
      l("77125", "SF VANILLA SYRUP 750ML", 2, "BTL", 6.2),
      // page 2
      l("77133", "CARAMEL SYRUP 750ML", 4, "BTL", 6.2),
      l("77190", "DARK CHOC SAUCE 64OZ", 2, "JUG", 13.75),
      l("40812", "HOT CUP 12OZ 1000/CS", 1, "CS", 74.0),
      l("40816", "HOT CUP 16OZ 1000/CS", 1, "CS", 86.0),
      l("40912", "LID HOT 12/16OZ 1000/CS", 2, "CS", 52.0),
      l("31032", "OAT MILK BARISTA 32OZ 12/CS", 2, "CS", 38.4),
      l("66120", "SANITIZER TABS QUAT 150CT", 1, "EA", 14.5),
      l("90221", "CHOC CHIP COOKIE", 48, "EA", 0.95),
    ],
    fees: [{ label: "Delivery fee", amount: 12.0 }],
    expected: {
      adjustments: [
        { sku: "MLK-WHL-GAL", quantity: 6 },
        { sku: "MLK-2PC-GAL", quantity: 3 },
        { sku: "CRM-HNH-QT", quantity: 12 },
        { sku: "CRM-HVY-QT", quantity: 4 },
        { sku: "MLK-OAT-32", quantity: 24 }, // once, not 48
        { sku: "MLK-ALM-32", quantity: 12 },
        { sku: "BEAN-ESP-12", quantity: 12 },
        { sku: "BEAN-ESP-5LB", quantity: 2 },
        { sku: "BEAN-HSE-12", quantity: 6 },
        { sku: "BEAN-DCF-12", quantity: 6 },
        { sku: "SYR-VAN-750", quantity: 6 },
        { sku: "SYR-SFV-750", quantity: 2 },
        { sku: "SYR-CAR-750", quantity: 4 },
        { sku: "SCE-CHO-64", quantity: 2 },
        { sku: "CUP-HOT-12", quantity: 20 },
        { sku: "CUP-HOT-16", quantity: 20 },
        { sku: "LID-HOT-1216", quantity: 20 }, // 2 x 1000 / 100
        { sku: "PST-CKE-CHO", quantity: 48 },
      ],
      flags: [
        { match: "oat", category: "duplicate", why: "Line 18 on page 2 repeats line 5 on page 1" },
        { match: "sanitizer", category: "not_in_catalog", why: "Sanitizer is not a catalog item" },
      ],
    },
  },

  // ---- 1 with odd pack sizes ----
  {
    id: "19-odd-packs",
    tests: "Odd packs: 4/1 GAL, 6/CS, 600/CS, 500/CS, half a case, 6-packs; one that does not divide evenly; two near-miss sizes",
    format: "pdf",
    font: "Helvetica",
    supplier: BROADLINE,
    invoiceNo: "BC-443918",
    date: "2026-11-26",
    lines: [
      l("12004", "WHOLE MILK 4/1 GAL", 2, "CS", 15.4),
      l("31033", "OAT MILK BARISTA 32OZ 6/CS", 3, "CS", 19.8),
      l("40813", "HOT CUP 12OZ 600/CS", 2, "CS", 46.0),
      l("40913", "LID HOT 12/16OZ 500/CS", 3, "CS", 27.0),
      l("77122", "VANILLA SYRUP 750ML 12/CS", 0.5, "CS", 72.0),
      l("90231", "BLUEBERRY MUFFIN 6PK", 4, "PK", 7.2),
      l("66002", "CUP SLEEVE KRAFT 1250/CS", 1, "CS", 63.0),
      l("58120", "ESPRESSO BLEND 2LB BAG", 3, "EA", 26.0),
      l("12012", "HALF & HALF PINT 24/CS", 1, "CS", 31.0),
    ],
    expected: {
      adjustments: [
        { sku: "MLK-WHL-GAL", quantity: 8 }, // 2 cases x 4 x 1 gal
        { sku: "MLK-OAT-32", quantity: 18 }, // 3 x 6
        { sku: "CUP-HOT-12", quantity: 24 }, // 2 x 600 / 50
        { sku: "LID-HOT-1216", quantity: 15 }, // 3 x 500 / 100
        { sku: "SYR-VAN-750", quantity: 6 }, // half of 12
        { sku: "PST-MUF-BLU", quantity: 24 }, // 4 x 6
      ],
      flags: [
        { match: "sleeve", category: ["other", "low_confidence"], why: "1250 / 100 = 12.5 packs, not a whole number" },
        { match: "2 ?lb", category: ["not_in_catalog", "other"], why: "Catalog has 12 oz and 5 lb bags only" },
        { match: "pint", category: ["not_in_catalog", "other"], why: "Catalog has quart cartons only" },
      ],
    },
  },

  // ---- 1 with a credit / return line ----
  {
    id: "20-credit-return",
    tests: "Credit: a return line with negative quantity sits among normal lines and must not add stock",
    format: "pdf",
    font: "Helvetica",
    supplier: SYRUP,
    invoiceNo: "SW-90688",
    date: "2026-11-27",
    lines: [
      l("S-101", "Vanilla Syrup 750mL", 6, "BTL", 6.2),
      l("S-212", "Caramel Syrup 1 LTR", 2, "BTL", 7.9),
      l("S-131", "CR - Hazelnut Syrup 750mL - RETURN RA#4471", -2, "BTL", 6.2),
      l("C-640", "Dk Choc Sauce 64oz", 1, "JUG", 13.75),
    ],
    fees: [{ label: "Bottle return credit", amount: -3.0 }],
    note: "Credit lines are shown as negative quantities.",
    expected: {
      adjustments: [
        { sku: "SYR-VAN-750", quantity: 6 },
        { sku: "SYR-CAR-1L", quantity: 2 },
        { sku: "SCE-CHO-64", quantity: 1 },
      ],
      flags: [{ match: "hazelnut", category: ["not_received", "other"], why: "A return going back to the supplier, not a delivery" }],
    },
  },
];
