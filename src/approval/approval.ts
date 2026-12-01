import { createHash } from "node:crypto";
import type { AdjustmentRow, Store } from "../db/store";
import type { CatalogPort } from "../types";

/**
 * The human approval step. This module is the only caller of
 * CatalogPort.addStock, i.e. the only path from this app to a Square write.
 */

export class ApprovalError extends Error {}

export type Decision = { action: "approve"; quantity?: number } | { action: "reject" } | { action: "reset" };

/** Records the owner's decision on one proposed adjustment. Does not call Square. */
export function decide(store: Store, adjustmentId: number, decision: Decision): AdjustmentRow {
  const row = store.getAdjustment(adjustmentId);
  if (!row) throw new ApprovalError(`Adjustment ${adjustmentId} not found.`);
  if (row.status === "applied" || row.status === "applying") {
    throw new ApprovalError(`Adjustment ${adjustmentId} is already ${row.status} and can no longer be changed.`);
  }

  let changed: boolean;
  if (decision.action === "approve") {
    const quantity = decision.quantity ?? row.quantity;
    if (!Number.isInteger(quantity) || quantity <= 0) throw new ApprovalError("Quantity must be a positive whole number.");
    changed = store.decideAdjustment(adjustmentId, "approved", quantity);
  } else if (decision.action === "reject") {
    changed = store.decideAdjustment(adjustmentId, "rejected", null);
  } else {
    changed = store.decideAdjustment(adjustmentId, "pending", null);
  }
  if (!changed) throw new ApprovalError(`Adjustment ${adjustmentId} changed state while you were deciding. Reload and try again.`);
  return store.getAdjustment(adjustmentId)!;
}

/**
 * Sends every approved (and only approved) adjustment of an invoice to Square
 * in one batch change.
 *
 * Two layers stop a double apply:
 *  1. claimApproved atomically moves rows approved -> applying, so a second
 *     click or concurrent request finds nothing to send.
 *  2. The Square idempotency key is derived from the rows being sent, so a
 *     retry after a timeout (where Square did apply the change) cannot add the
 *     stock a second time. Square rejects the retry, because the request
 *     timestamp differs; the lines stay approved with that error shown.
 */
export async function applyApproved(store: Store, catalog: CatalogPort, invoiceId: number): Promise<{ applied: AdjustmentRow[] }> {
  if (!store.getInvoice(invoiceId)) throw new ApprovalError(`Invoice ${invoiceId} not found.`);

  const claimed = store.claimApproved(invoiceId);
  if (claimed.length === 0) return { applied: [] };
  const ids = claimed.map((row) => row.id);

  const changes = claimed.map((row) => ({
    variationId: row.variation_id,
    quantity: row.approved_quantity ?? row.quantity,
    referenceId: `invoice-${invoiceId}-adj-${row.id}`,
  }));
  const idempotencyKey = idempotencyKeyFor(invoiceId, claimed);

  try {
    await catalog.addStock(changes, idempotencyKey);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.releaseClaim(ids, message);
    throw new ApprovalError(`Square did not accept the changes, nothing was marked applied: ${message}`);
  }

  store.markApplied(ids);
  refreshInvoiceStatus(store, invoiceId);
  return { applied: ids.map((id) => store.getAdjustment(id)!) };
}

/**
 * Stable for the same rows and quantities. created_at is included because row
 * ids restart at 1 when the SQLite file is deleted, while Square remembers old
 * keys: without it, a fresh database could reuse a key Square has already seen.
 */
export function idempotencyKeyFor(invoiceId: number, rows: Array<Pick<AdjustmentRow, "id" | "variation_id" | "quantity" | "approved_quantity" | "created_at">>): string {
  const fingerprint = rows.map((row) => `invoice-${invoiceId}-adj-${row.id}:${row.created_at}:${row.variation_id}:${row.approved_quantity ?? row.quantity}`).join("|");
  return createHash("sha256").update(fingerprint).digest("hex").slice(0, 40);
}

/** An invoice is completed once no adjustment is still waiting on the owner or on Square. */
export function refreshInvoiceStatus(store: Store, invoiceId: number) {
  const invoice = store.getInvoice(invoiceId);
  if (!invoice || invoice.status === "processing" || invoice.status === "failed") return;
  const open = store.listAdjustments(invoiceId).some((row) => row.status === "pending" || row.status === "approved" || row.status === "applying");
  store.setInvoiceStatus(invoiceId, open ? "needs_review" : "completed");
}
