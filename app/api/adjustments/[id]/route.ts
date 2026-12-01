import { ApprovalError, decide, refreshInvoiceStatus, type Decision } from "@/src/approval/approval";
import { errorResponse, getDeps } from "@/src/server/deps";

/** Records the owner's decision on one line. Body: { action: "approve" | "reject" | "reset", quantity? } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { store } = await getDeps();
    const body = (await request.json()) as { action?: string; quantity?: unknown };

    let decision: Decision;
    if (body.action === "approve") {
      decision = { action: "approve", quantity: body.quantity === undefined ? undefined : Number(body.quantity) };
    } else if (body.action === "reject" || body.action === "reset") {
      decision = { action: body.action };
    } else {
      return errorResponse("action must be approve, reject or reset.", 400);
    }

    const row = decide(store, Number((await params).id), decision);
    refreshInvoiceStatus(store, row.invoice_id);
    return Response.json({ adjustment: row });
  } catch (err) {
    return errorResponse(err, err instanceof ApprovalError ? 409 : 500);
  }
}
