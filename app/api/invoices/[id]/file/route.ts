import fs from "node:fs";
import { errorResponse, getDeps } from "@/src/server/deps";

/** Serves the uploaded invoice so the owner can check it against the proposals. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { store } = await getDeps();
    const invoice = store.getInvoice(Number((await params).id));
    if (!invoice?.file_path || !fs.existsSync(invoice.file_path)) return errorResponse("File not found.", 404);
    return new Response(new Uint8Array(fs.readFileSync(invoice.file_path)), {
      headers: { "Content-Type": invoice.media_type, "Content-Disposition": "inline" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
