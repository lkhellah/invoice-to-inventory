"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

interface Adjustment {
  id: number;
  line_number: number | null;
  line_text: string;
  sku: string;
  item_name: string;
  variation_name: string;
  quantity: number;
  unit: string;
  confidence: number;
  reasoning: string;
  current_count: number;
  status: "pending" | "approved" | "rejected" | "applying" | "applied";
  approved_quantity: number | null;
  apply_error: string | null;
}

interface Flag {
  id: number;
  line_number: number | null;
  line_text: string;
  category: string;
  reason: string;
  source: "agent" | "harness";
}

interface Trace {
  id: number;
  step: number;
  kind: "model" | "tool";
  name: string;
  is_error: boolean;
  latency_ms: number;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  input: string | null;
  output: string | null;
}

interface Detail {
  invoice: { id: number; filename: string; status: string; error: string | null };
  stockIsLive: boolean;
  adjustments: Adjustment[];
  flags: Flag[];
  run: { status: string; steps: number; latency_ms: number | null; cost_usd: number; summary: string | null; error: string | null; model: string } | null;
  traces: Trace[];
}

const FLAG_LABEL: Record<string, string> = {
  not_in_catalog: "Not in catalog",
  ambiguous: "Ambiguous",
  low_confidence: "Low confidence",
  duplicate: "Possible duplicate",
  not_received: "Not received",
  other: "Needs a look",
};

async function post(url: string, body?: unknown) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json();
  if (!response.ok) throw new Error(json.error ?? "Request failed");
  return json;
}

export default function ApprovalPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/invoices/${id}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setDetail(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while the agent is still reading the invoice.
  const processing = detail?.invoice.status === "processing";
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [processing, load]);

  async function act(run: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await run();
      if (done) setNotice(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await load();
    setBusy(false);
  }

  if (!detail) return error ? <div className="banner error">{error}</div> : <p className="muted">Loading…</p>;

  const { invoice, adjustments, flags, run, traces } = detail;
  const quantityOf = (a: Adjustment) => {
    const edited = edits[a.id];
    return edited !== undefined ? Number(edited) : (a.approved_quantity ?? a.quantity);
  };
  const validQuantity = (a: Adjustment) => Number.isInteger(quantityOf(a)) && quantityOf(a) > 0;
  const approvedCount = adjustments.filter((a) => a.status === "approved").length;
  const pendingCount = adjustments.filter((a) => a.status === "pending").length;
  const appliedCount = adjustments.filter((a) => a.status === "applied").length;

  return (
    <>
      <div className="row spread">
        <div>
          <h1>Invoice #{invoice.id}</h1>
          <span className="muted">
            {invoice.filename} ·{" "}
            <a href={`/api/invoices/${invoice.id}/file`} target="_blank" rel="noreferrer">
              View invoice
            </a>
          </span>
        </div>
        <a href="/">All invoices</a>
      </div>

      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner info">{notice}</div>}

      {processing && (
        <div className="card" style={{ marginTop: 18 }}>
          <span className="spinner" />
          The agent is reading the invoice and matching lines to your catalog. This usually takes under a minute.
        </div>
      )}

      {invoice.status === "failed" && <div className="banner error">The agent could not process this invoice: {invoice.error ?? run?.error}</div>}
      {run?.status === "max_steps" && <div className="banner error">The agent hit its step limit. Lines it did not reach are listed under “Needs your attention”.</div>}
      {run?.status === "failed" && invoice.status !== "failed" && <div className="banner error">The agent run failed part-way: {run.error}. Lines it did not reach are flagged below.</div>}

      {run?.summary && (
        <p style={{ marginTop: 18, whiteSpace: "pre-wrap" }}>
          <b>Agent summary.</b> {run.summary}
        </p>
      )}

      {!processing && adjustments.length > 0 && (
        <>
          <h2>Proposed stock updates</h2>
          {!detail.stockIsLive && <p className="muted small">Square is unreachable; current counts are from when the proposal was made.</p>}
          <div className="card scroll">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Current → new</th>
                  <th className="num">Add</th>
                  <th>Confidence</th>
                  <th>Agent’s reasoning</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((a) => {
                  const locked = a.status === "applied" || a.status === "applying";
                  return (
                    <tr key={a.id} className={a.status === "rejected" ? "rejected" : ""}>
                      <td>
                        <div className="item-name">{a.item_name}</div>
                        <div className="small">
                          {a.variation_name} · {a.sku}
                        </div>
                        <div className="line-text">
                          Line {a.line_number}: {a.line_text}
                        </div>
                      </td>
                      <td className="num">
                        {a.status === "applied" ? (
                          <span className="new-count">now {a.current_count}</span>
                        ) : (
                          <>
                            {a.current_count}
                            <span className="arrow">→</span>
                            <span className="new-count">{validQuantity(a) ? a.current_count + quantityOf(a) : "?"}</span>
                          </>
                        )}
                      </td>
                      <td className="num">
                        {locked ? (
                          `+${a.approved_quantity ?? a.quantity}`
                        ) : (
                          <input
                            type="number"
                            min={1}
                            step={1}
                            aria-label={`Quantity to add for ${a.item_name}`}
                            disabled={a.status === "rejected"}
                            value={edits[a.id] ?? String(a.approved_quantity ?? a.quantity)}
                            onChange={(e) => setEdits({ ...edits, [a.id]: e.target.value })}
                          />
                        )}
                        {!locked && quantityOf(a) !== a.quantity && <div className="muted small">agent: +{a.quantity}</div>}
                      </td>
                      <td>
                        <span className={`chip ${a.confidence >= 0.9 ? "good" : "warn"}`}>{Math.round(a.confidence * 100)}%</span>
                      </td>
                      <td className="reasoning">
                        {a.reasoning}
                        {a.apply_error && <div className="banner error small">Square error: {a.apply_error}</div>}
                      </td>
                      <td>
                        {a.status === "applied" && <span className="chip good">Applied to Square</span>}
                        {a.status === "applying" && <span className="chip">Applying…</span>}
                        {a.status === "pending" && (
                          <div className="row nowrap">
                            <button className="primary" disabled={busy || !validQuantity(a)} onClick={() => act(() => post(`/api/adjustments/${a.id}`, { action: "approve", quantity: quantityOf(a) }))}>
                              Approve
                            </button>
                            <button className="danger" disabled={busy} onClick={() => act(() => post(`/api/adjustments/${a.id}`, { action: "reject" }))}>
                              Reject
                            </button>
                          </div>
                        )}
                        {a.status === "approved" && (
                          <div className="row">
                            <span className="chip good">Approved</span>
                            {quantityOf(a) !== (a.approved_quantity ?? a.quantity) && (
                              <button disabled={busy || !validQuantity(a)} onClick={() => act(() => post(`/api/adjustments/${a.id}`, { action: "approve", quantity: quantityOf(a) }))}>
                                Save quantity
                              </button>
                            )}
                            <button className="link" disabled={busy} onClick={() => act(() => post(`/api/adjustments/${a.id}`, { action: "reset" }))}>
                              Undo
                            </button>
                          </div>
                        )}
                        {a.status === "rejected" && (
                          <div className="row">
                            <span className="chip bad">Rejected</span>
                            <button className="link" disabled={busy} onClick={() => act(() => post(`/api/adjustments/${a.id}`, { action: "reset" }))}>
                              Undo
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="applybar row spread">
            <span>
              <b>{approvedCount}</b> approved, {pendingCount} waiting on you
              {appliedCount > 0 && `, ${appliedCount} already in Square`}
            </span>
            <button
              className="primary"
              disabled={busy || approvedCount === 0}
              onClick={() => act(async () => post(`/api/invoices/${invoice.id}/apply`), `Sent ${approvedCount} approved ${approvedCount === 1 ? "line" : "lines"} to Square.`)}
            >
              Apply {approvedCount || ""} approved to Square
            </button>
          </div>
        </>
      )}

      {!processing && flags.length > 0 && (
        <>
          <h2>Needs your attention ({flags.length})</h2>
          <p className="muted small">The agent did not propose a change for these lines. Update them in Square yourself if needed.</p>
          <div className="card">
            {flags.map((f) => (
              <div className="flag" key={f.id}>
                <div className="row">
                  <span className="chip warn">{FLAG_LABEL[f.category] ?? f.category}</span>
                  <span className="line-text">
                    {f.line_number != null && `Line ${f.line_number}: `}
                    {f.line_text}
                  </span>
                </div>
                <div style={{ marginTop: 6 }}>{f.reason}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {run && !processing && (
        <>
          <h2>Agent run</h2>
          <div className="card stats">
            <div className="stat">
              <b>{run.steps}</b>
              <span className="muted small">model calls</span>
            </div>
            <div className="stat">
              <b>{traces.filter((t) => t.kind === "tool").length}</b>
              <span className="muted small">tool calls</span>
            </div>
            <div className="stat">
              <b>{run.latency_ms != null ? `${(run.latency_ms / 1000).toFixed(1)}s` : "–"}</b>
              <span className="muted small">latency</span>
            </div>
            <div className="stat">
              <b>${run.cost_usd.toFixed(4)}</b>
              <span className="muted small">model cost</span>
            </div>
            <div className="stat">
              <b>{run.model}</b>
              <span className="muted small">model</span>
            </div>
          </div>

          <details>
            <summary>Trace ({traces.length} events)</summary>
            <div className="card scroll">
              <table className="trace">
                <thead>
                  <tr>
                    <th>Step</th>
                    <th>Call</th>
                    <th className="num">Latency</th>
                    <th className="num">Tokens in / out</th>
                    <th className="num">Cost</th>
                    <th>Input → output</th>
                  </tr>
                </thead>
                <tbody>
                  {traces.map((t) => (
                    <tr key={t.id}>
                      <td>{t.step}</td>
                      <td>
                        {t.kind === "model" ? <b>{t.name}</b> : t.name} {t.is_error && <span className="chip bad">error</span>}
                      </td>
                      <td className="num">{t.latency_ms} ms</td>
                      <td className="num">{t.kind === "model" ? `${t.tokens_in} / ${t.tokens_out}` : ""}</td>
                      <td className="num">{t.cost_usd != null ? `$${t.cost_usd.toFixed(4)}` : ""}</td>
                      <td>
                        {t.kind === "tool" && (
                          <code>
                            {t.input} → {t.output}
                          </code>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </>
  );
}
