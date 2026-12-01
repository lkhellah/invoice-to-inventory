import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { AdjustmentStatus, FlagCategory } from "../types";
import { SCHEMA } from "./schema";

export interface InvoiceRow {
  id: number;
  filename: string;
  media_type: string;
  file_path: string | null;
  status: "processing" | "needs_review" | "completed" | "failed";
  error: string | null;
  created_at: string;
}

export interface LineItemRow {
  id: number;
  invoice_id: number;
  line_number: number;
  line_text: string;
  description: string;
  quantity: number | null;
  unit: string | null;
  status: "unresolved" | "proposed" | "flagged";
}

export interface AdjustmentRow {
  id: number;
  invoice_id: number;
  line_item_id: number;
  variation_id: string;
  sku: string;
  item_name: string;
  variation_name: string;
  quantity: number;
  unit: string;
  confidence: number;
  reasoning: string;
  count_at_proposal: number | null;
  status: AdjustmentStatus;
  approved_quantity: number | null;
  apply_error: string | null;
  decided_at: string | null;
  applied_at: string | null;
  created_at: string;
}

export interface FlagRow {
  id: number;
  invoice_id: number;
  line_item_id: number | null;
  line_text: string;
  category: FlagCategory;
  reason: string;
  source: "agent" | "harness";
  created_at: string;
}

export interface RunRow {
  id: number;
  invoice_id: number;
  model: string;
  status: "running" | "completed" | "max_steps" | "failed";
  steps: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number | null;
  error: string | null;
  summary: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface TraceEvent {
  runId: number;
  step: number;
  kind: "model" | "tool";
  name: string;
  input: unknown;
  output: unknown;
  isError?: boolean;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number;
}

/** All SQL lives here. Synchronous (better-sqlite3), one file, no ORM. */
export class Store {
  readonly db: Database.Database;

  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  // ---- invoices ----

  createInvoice(v: { filename: string; mediaType: string; filePath?: string }): number {
    const r = this.db.prepare("INSERT INTO invoices (filename, media_type, file_path) VALUES (?, ?, ?)").run(v.filename, v.mediaType, v.filePath ?? null);
    return Number(r.lastInsertRowid);
  }

  setInvoiceStatus(id: number, status: InvoiceRow["status"], error: string | null = null) {
    this.db.prepare("UPDATE invoices SET status = ?, error = ? WHERE id = ?").run(status, error, id);
  }

  getInvoice(id: number) {
    return this.db.prepare("SELECT * FROM invoices WHERE id = ?").get(id) as InvoiceRow | undefined;
  }

  listInvoices() {
    return this.db.prepare("SELECT * FROM invoices ORDER BY id DESC").all() as InvoiceRow[];
  }

  // ---- line items ----

  upsertLineItem(invoiceId: number, v: { lineNumber: number; lineText: string; description: string; quantity: number | null; unit: string | null }) {
    this.db
      .prepare(
        `INSERT INTO line_items (invoice_id, line_number, line_text, description, quantity, unit) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (invoice_id, line_number) DO UPDATE SET
           line_text = excluded.line_text, description = excluded.description, quantity = excluded.quantity, unit = excluded.unit`,
      )
      .run(invoiceId, v.lineNumber, v.lineText, v.description, v.quantity, v.unit);
  }

  getLineItem(invoiceId: number, lineNumber: number) {
    return this.db.prepare("SELECT * FROM line_items WHERE invoice_id = ? AND line_number = ?").get(invoiceId, lineNumber) as LineItemRow | undefined;
  }

  listLineItems(invoiceId: number) {
    return this.db.prepare("SELECT * FROM line_items WHERE invoice_id = ? ORDER BY line_number").all(invoiceId) as LineItemRow[];
  }

  unresolvedLineItems(invoiceId: number) {
    return this.listLineItems(invoiceId).filter((l) => l.status === "unresolved");
  }

  // ---- adjustments ----

  /** Inserts a PENDING adjustment and marks its line as proposed, atomically. */
  createAdjustment(v: {
    invoiceId: number;
    lineItemId: number;
    variationId: string;
    sku: string;
    itemName: string;
    variationName: string;
    quantity: number;
    unit: string;
    confidence: number;
    reasoning: string;
    countAtProposal: number | null;
  }): number {
    return this.db.transaction(() => {
      const r = this.db
        .prepare(
          `INSERT INTO adjustments (invoice_id, line_item_id, variation_id, sku, item_name, variation_name, quantity, unit, confidence, reasoning, count_at_proposal)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(v.invoiceId, v.lineItemId, v.variationId, v.sku, v.itemName, v.variationName, v.quantity, v.unit, v.confidence, v.reasoning, v.countAtProposal);
      this.db.prepare("UPDATE line_items SET status = 'proposed' WHERE id = ?").run(v.lineItemId);
      return Number(r.lastInsertRowid);
    })();
  }

  getAdjustment(id: number) {
    return this.db.prepare("SELECT * FROM adjustments WHERE id = ?").get(id) as AdjustmentRow | undefined;
  }

  listAdjustments(invoiceId: number) {
    return this.db.prepare("SELECT * FROM adjustments WHERE invoice_id = ? ORDER BY id").all(invoiceId) as AdjustmentRow[];
  }

  findAdjustmentForVariation(invoiceId: number, variationId: string) {
    return this.db.prepare("SELECT * FROM adjustments WHERE invoice_id = ? AND variation_id = ? LIMIT 1").get(invoiceId, variationId) as AdjustmentRow | undefined;
  }

  /** Owner decision. Refuses to touch a row that is being or has been applied. */
  decideAdjustment(id: number, status: "approved" | "rejected" | "pending", approvedQuantity: number | null): boolean {
    const r = this.db
      .prepare(
        `UPDATE adjustments SET status = ?, approved_quantity = ?, decided_at = datetime('now'), apply_error = NULL
         WHERE id = ? AND status IN ('pending', 'approved', 'rejected')`,
      )
      .run(status, approvedQuantity, id);
    return r.changes === 1;
  }

  /**
   * Atomically moves every approved row of an invoice to 'applying' and returns
   * them. A second concurrent caller gets an empty list, so a double click can
   * never send the same adjustment to Square twice.
   */
  claimApproved(invoiceId: number): AdjustmentRow[] {
    return this.db.prepare("UPDATE adjustments SET status = 'applying' WHERE invoice_id = ? AND status = 'approved' RETURNING *").all(invoiceId) as AdjustmentRow[];
  }

  markApplied(ids: number[]) {
    const stmt = this.db.prepare("UPDATE adjustments SET status = 'applied', applied_at = datetime('now'), apply_error = NULL WHERE id = ? AND status = 'applying'");
    this.db.transaction(() => ids.forEach((id) => stmt.run(id)))();
  }

  /** Square call failed: put rows back to 'approved' so the owner can retry. */
  releaseClaim(ids: number[], error: string) {
    const stmt = this.db.prepare("UPDATE adjustments SET status = 'approved', apply_error = ? WHERE id = ? AND status = 'applying'");
    this.db.transaction(() => ids.forEach((id) => stmt.run(error, id)))();
  }

  // ---- flags ----

  /** Inserts a flag and, when tied to a line, marks that line as flagged. */
  createFlag(v: { invoiceId: number; lineItemId: number | null; lineText: string; category: FlagCategory; reason: string; source?: "agent" | "harness" }): number {
    return this.db.transaction(() => {
      const r = this.db
        .prepare("INSERT INTO flags (invoice_id, line_item_id, line_text, category, reason, source) VALUES (?, ?, ?, ?, ?, ?)")
        .run(v.invoiceId, v.lineItemId, v.lineText, v.category, v.reason, v.source ?? "agent");
      if (v.lineItemId != null) this.db.prepare("UPDATE line_items SET status = 'flagged' WHERE id = ?").run(v.lineItemId);
      return Number(r.lastInsertRowid);
    })();
  }

  listFlags(invoiceId: number) {
    return this.db.prepare("SELECT * FROM flags WHERE invoice_id = ? ORDER BY id").all(invoiceId) as FlagRow[];
  }

  // ---- runs and traces ----

  createRun(invoiceId: number, model: string): number {
    return Number(this.db.prepare("INSERT INTO agent_runs (invoice_id, model) VALUES (?, ?)").run(invoiceId, model).lastInsertRowid);
  }

  finishRun(id: number, v: { status: RunRow["status"]; steps: number; latencyMs: number; error?: string | null; summary?: string | null }) {
    this.db
      .prepare(
        `UPDATE agent_runs SET status = ?, steps = ?, latency_ms = ?, error = ?, summary = ?, finished_at = datetime('now'),
           input_tokens  = (SELECT COALESCE(SUM(COALESCE(input_tokens,0) + COALESCE(cache_read_tokens,0) + COALESCE(cache_write_tokens,0)), 0) FROM trace_events WHERE run_id = ?),
           output_tokens = (SELECT COALESCE(SUM(output_tokens), 0) FROM trace_events WHERE run_id = ?),
           cost_usd      = (SELECT COALESCE(SUM(cost_usd), 0) FROM trace_events WHERE run_id = ?)
         WHERE id = ?`,
      )
      .run(v.status, v.steps, v.latencyMs, v.error ?? null, v.summary ?? null, id, id, id, id);
  }

  getRun(id: number) {
    return this.db.prepare("SELECT * FROM agent_runs WHERE id = ?").get(id) as RunRow | undefined;
  }

  latestRun(invoiceId: number) {
    return this.db.prepare("SELECT * FROM agent_runs WHERE invoice_id = ? ORDER BY id DESC LIMIT 1").get(invoiceId) as RunRow | undefined;
  }

  addTrace(e: TraceEvent) {
    this.db
      .prepare(
        `INSERT INTO trace_events (run_id, step, kind, name, input_json, output_json, is_error, latency_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        e.runId,
        e.step,
        e.kind,
        e.name,
        JSON.stringify(e.input),
        JSON.stringify(e.output),
        e.isError ? 1 : 0,
        Math.round(e.latencyMs),
        e.inputTokens ?? null,
        e.outputTokens ?? null,
        e.cacheReadTokens ?? null,
        e.cacheWriteTokens ?? null,
        e.costUsd ?? null,
      );
  }

  listTraces(runId: number) {
    return this.db.prepare("SELECT * FROM trace_events WHERE run_id = ? ORDER BY id").all(runId) as Array<{
      id: number;
      step: number;
      kind: "model" | "tool";
      name: string;
      input_json: string;
      output_json: string;
      is_error: number;
      latency_ms: number;
      input_tokens: number | null;
      output_tokens: number | null;
      cache_read_tokens: number | null;
      cache_write_tokens: number | null;
      cost_usd: number | null;
    }>;
  }
}
