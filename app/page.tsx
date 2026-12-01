"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

interface Invoice {
  id: number;
  filename: string;
  status: string;
  created_at: string;
}

const STATUS_CHIP: Record<string, string> = { needs_review: "warn", completed: "good", failed: "bad", processing: "" };
const STATUS_LABEL: Record<string, string> = { needs_review: "Needs review", completed: "Completed", failed: "Failed", processing: "Reading…" };

export default function UploadPage() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/invoices")
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error);
        setInvoices(body.invoices);
      })
      .catch((err) => setError(err.message));
  }, []);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/invoices", { method: "POST", body: new FormData(event.currentTarget) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      router.push(`/invoices/${body.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Receive a delivery</h1>
      <p className="muted">Upload a supplier invoice. The agent drafts the stock updates; nothing changes in Square until you approve each line.</p>

      {error && <div className="banner error">{error}</div>}

      <form className="card row" onSubmit={upload} style={{ marginTop: 18 }}>
        <input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif" required />
        <button className="primary" disabled={busy}>
          {busy ? "Uploading…" : "Upload invoice"}
        </button>
        <span className="muted small">PDF or photo, up to 20 MB</span>
      </form>

      <h2>Invoices</h2>
      <div className="card">
        {invoices.length === 0 ? (
          <span className="muted">No invoices yet. Sample invoices are in evals/invoices/.</span>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>File</th>
                <th>Status</th>
                <th>Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td>{invoice.id}</td>
                  <td>
                    <a href={`/invoices/${invoice.id}`}>{invoice.filename}</a>
                  </td>
                  <td>
                    <span className={`chip ${STATUS_CHIP[invoice.status] ?? ""}`}>{STATUS_LABEL[invoice.status] ?? invoice.status}</span>
                  </td>
                  <td className="muted">{invoice.created_at} UTC</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
