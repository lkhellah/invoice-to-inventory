import { ApprovalError, applyApproved } from "@/src/approval/approval";
import { errorResponse, getDeps } from "@/src/server/deps";

/** Sends this invoice's approved lines to Square. The only route that writes to Square. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { store, catalog } = await getDeps();
    const { applied } = await applyApproved(store, catalog, Number((await params).id));
    return Response.json({ applied: applied.length });
  } catch (err) {
    return errorResponse(err, err instanceof ApprovalError ? 409 : 500);
  }
}
