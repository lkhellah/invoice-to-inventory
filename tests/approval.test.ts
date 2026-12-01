import { describe, expect, it } from "vitest";
import { executeTool } from "../src/agent/tools";
import { ApprovalError, applyApproved, decide, idempotencyKeyFor } from "../src/approval/approval";
import { line, setup } from "./helpers";

const OAT = "VAR-MLK-OAT-32"; // starts at 10
const WHOLE = "VAR-MLK-WHL-GAL"; // starts at 6
const CREAM = "VAR-CRM-HVY-QT"; // starts at 2

/** An invoice with three pending adjustments: oat +24, whole +4, cream +3. */
async function threePending() {
  const s = setup();
  await executeTool("record_line_items", { lines: [line(1, "Oat"), line(2, "Whole"), line(3, "Cream")] }, s.ctx);
  const base = { unit: "each", confidence: 0.95, reasoning: "test" };
  await executeTool("propose_adjustment", { ...base, line_number: 1, variation_id: OAT, quantity: 24 }, s.ctx);
  await executeTool("propose_adjustment", { ...base, line_number: 2, variation_id: WHOLE, quantity: 4 }, s.ctx);
  await executeTool("propose_adjustment", { ...base, line_number: 3, variation_id: CREAM, quantity: 3 }, s.ctx);
  s.store.setInvoiceStatus(s.invoiceId, "needs_review");
  const [oat, whole, cream] = s.store.listAdjustments(s.invoiceId).map((a) => a.id) as [number, number, number];
  return { ...s, oat, whole, cream };
}

describe("decide", () => {
  it("approves at the proposed quantity by default", async () => {
    const { store, oat } = await threePending();
    expect(decide(store, oat, { action: "approve" })).toMatchObject({ status: "approved", approved_quantity: 24 });
  });

  it("approves at an edited quantity and keeps the agent's original", async () => {
    const { store, oat } = await threePending();
    expect(decide(store, oat, { action: "approve", quantity: 12 })).toMatchObject({ status: "approved", quantity: 24, approved_quantity: 12 });
  });

  it.each([0, -1, 1.5])("refuses an edited quantity of %s", async (quantity) => {
    const { store, oat } = await threePending();
    expect(() => decide(store, oat, { action: "approve", quantity })).toThrow(ApprovalError);
  });

  it("rejects, and lets the owner change their mind before applying", async () => {
    const { store, oat } = await threePending();
    expect(decide(store, oat, { action: "reject" }).status).toBe("rejected");
    expect(decide(store, oat, { action: "approve" }).status).toBe("approved");
    expect(decide(store, oat, { action: "reset" }).status).toBe("pending");
  });

  it("does not call Square", async () => {
    const { store, catalog, oat } = await threePending();
    decide(store, oat, { action: "approve" });
    expect(catalog.counts[OAT]).toBe(10);
  });
});

describe("applyApproved", () => {
  it("sends only approved lines to Square, at the approved quantity", async () => {
    const { store, catalog, invoiceId, oat, whole, cream } = await threePending();
    decide(store, oat, { action: "approve", quantity: 12 }); // edited
    decide(store, whole, { action: "reject" });
    // cream left pending

    const { applied } = await applyApproved(store, catalog, invoiceId);

    expect(applied.map((a) => a.id)).toEqual([oat]);
    expect(catalog.counts[OAT]).toBe(22); // 10 + 12, not + 24
    expect(catalog.counts[WHOLE]).toBe(6); // rejected: untouched
    expect(catalog.counts[CREAM]).toBe(2); // pending: untouched
    expect(store.getAdjustment(oat)).toMatchObject({ status: "applied" });
    expect(store.getAdjustment(cream)?.status).toBe("pending");
    expect(store.getInvoice(invoiceId)?.status).toBe("needs_review"); // cream still open
  });

  it("does nothing when nothing is approved", async () => {
    const { store, catalog, invoiceId } = await threePending();
    expect((await applyApproved(store, catalog, invoiceId)).applied).toEqual([]);
    expect(catalog.appliedKeys.size).toBe(0);
  });

  it("cannot apply the same approval twice", async () => {
    const { store, catalog, invoiceId, oat } = await threePending();
    decide(store, oat, { action: "approve" });
    await applyApproved(store, catalog, invoiceId);
    const second = await applyApproved(store, catalog, invoiceId);

    expect(second.applied).toEqual([]);
    expect(catalog.counts[OAT]).toBe(34);
  });

  it("handles two concurrent apply requests without doubling stock", async () => {
    const { store, catalog, invoiceId, oat } = await threePending();
    decide(store, oat, { action: "approve" });
    const [a, b] = await Promise.all([applyApproved(store, catalog, invoiceId), applyApproved(store, catalog, invoiceId)]);

    expect(a.applied.length + b.applied.length).toBe(1);
    expect(catalog.counts[OAT]).toBe(34);
  });

  it("refuses to edit a line once it is applied", async () => {
    const { store, catalog, invoiceId, oat } = await threePending();
    decide(store, oat, { action: "approve" });
    await applyApproved(store, catalog, invoiceId);
    expect(() => decide(store, oat, { action: "reject" })).toThrow(/already applied/);
  });

  it("keeps lines approved, with the error, when Square fails, and a retry succeeds once", async () => {
    const { store, catalog, invoiceId, oat } = await threePending();
    decide(store, oat, { action: "approve" });
    catalog.failNextAddStock = "Square 500";

    await expect(applyApproved(store, catalog, invoiceId)).rejects.toThrow(/Square 500/);
    expect(store.getAdjustment(oat)).toMatchObject({ status: "approved", apply_error: "Square 500" });
    expect(catalog.counts[OAT]).toBe(10);

    await applyApproved(store, catalog, invoiceId);
    expect(store.getAdjustment(oat)).toMatchObject({ status: "applied", apply_error: null });
    expect(catalog.counts[OAT]).toBe(34);
  });

  it("derives a different Square idempotency key after the database is recreated", () => {
    const row = { id: 1, variation_id: OAT, quantity: 24, approved_quantity: null, created_at: "2026-11-30 10:00:00" };
    const key = idempotencyKeyFor(1, [row]);
    expect(idempotencyKeyFor(1, [{ ...row }])).toBe(key);
    // Same ids and quantity, but the row was created in a new database later.
    expect(idempotencyKeyFor(1, [{ ...row, created_at: "2026-11-30 10:05:00" }])).not.toBe(key);
    expect(idempotencyKeyFor(1, [{ ...row, approved_quantity: 23 }])).not.toBe(key);
  });

  it("marks the invoice completed when every line is decided and applied", async () => {
    const { store, catalog, invoiceId, oat, whole, cream } = await threePending();
    decide(store, oat, { action: "approve" });
    decide(store, whole, { action: "approve" });
    decide(store, cream, { action: "reject" });
    await applyApproved(store, catalog, invoiceId);
    expect(store.getInvoice(invoiceId)?.status).toBe("completed");
  });
});
