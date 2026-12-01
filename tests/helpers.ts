import { CAFE_CATALOG } from "../seed/catalog";
import { Store } from "../src/db/store";
import { MemoryCatalog } from "../src/square/catalog";

/** Fresh in-memory database and fake Square catalog with one invoice created. */
export function setup() {
  const store = new Store(":memory:");
  const catalog = new MemoryCatalog(CAFE_CATALOG);
  const invoiceId = store.createInvoice({ filename: "test.pdf", mediaType: "application/pdf" });
  return { store, catalog, invoiceId, ctx: { store, catalog, invoiceId } };
}

export const line = (lineNumber: number, description: string, quantity: number | null = 1, unit: string | null = "EA") => ({
  line_number: lineNumber,
  line_text: `${description} ${quantity ?? ""} ${unit ?? ""}`.trim(),
  description,
  quantity,
  unit,
});
