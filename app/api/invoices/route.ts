import fs from "node:fs";
import path from "node:path";
import { runAgent } from "@/src/agent/loop";
import { errorResponse, getDeps } from "@/src/server/deps";

const ALLOWED: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};
const MAX_BYTES = 20 * 1024 * 1024;

export async function GET() {
  try {
    const { store } = await getDeps();
    return Response.json({ invoices: store.listInvoices() });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Saves the upload, starts the agent in the background and returns the invoice id. */
export async function POST(request: Request) {
  try {
    const { store, catalog, model } = await getDeps();
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) return errorResponse("Attach a file in the 'file' field.", 400);

    const ext = path.extname(file.name).toLowerCase();
    const mediaType = ALLOWED[ext];
    if (!mediaType) return errorResponse("Upload a PDF, PNG, JPEG, WebP or GIF.", 400);
    if (file.size > MAX_BYTES) return errorResponse("File is larger than 20 MB.", 400);

    const data = Buffer.from(await file.arrayBuffer());
    const dir = path.resolve("data/uploads");
    fs.mkdirSync(dir, { recursive: true });
    const invoiceId = store.createInvoice({ filename: file.name, mediaType });
    const filePath = path.join(dir, `${invoiceId}${ext}`);
    fs.writeFileSync(filePath, data);
    store.db.prepare("UPDATE invoices SET file_path = ? WHERE id = ?").run(filePath, invoiceId);

    // Not awaited: the page polls the invoice until the run finishes.
    void runAgent({ invoiceId, file: { data, mediaType }, store, catalog, model }).catch((err) => {
      store.setInvoiceStatus(invoiceId, "failed", err instanceof Error ? err.message : String(err));
    });

    return Response.json({ id: invoiceId }, { status: 202 });
  } catch (err) {
    return errorResponse(err);
  }
}
