import { errorResponse, getDeps } from "@/src/server/deps";

/** Everything the approval page shows for one invoice. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { store, catalog } = await getDeps();
    const id = Number((await params).id);
    const invoice = store.getInvoice(id);
    if (!invoice) return errorResponse("Invoice not found.", 404);

    const adjustments = store.listAdjustments(id);
    const lines = new Map(store.listLineItems(id).map((l) => [l.id, l]));

    // Show live stock so "current -> new" is right even if stock moved since
    // the proposal. Fall back to the snapshot if Square is unreachable.
    let live: Record<string, number> = {};
    let stockIsLive = true;
    try {
      live = await catalog.getCounts([...new Set(adjustments.map((a) => a.variation_id))]);
    } catch {
      stockIsLive = false;
    }

    const run = store.latestRun(id);
    return Response.json({
      invoice: { ...invoice, file_path: undefined },
      stockIsLive,
      adjustments: adjustments.map((a) => ({
        ...a,
        line_number: lines.get(a.line_item_id)?.line_number ?? null,
        line_text: lines.get(a.line_item_id)?.line_text ?? "",
        current_count: live[a.variation_id] ?? a.count_at_proposal ?? 0,
      })),
      flags: store.listFlags(id).map((f) => ({ ...f, line_number: f.line_item_id ? (lines.get(f.line_item_id)?.line_number ?? null) : null })),
      run: run ?? null,
      traces: run
        ? store.listTraces(run.id).map((t) => ({
            id: t.id,
            step: t.step,
            kind: t.kind,
            name: t.name,
            is_error: t.is_error === 1,
            latency_ms: t.latency_ms,
            tokens_in: t.kind === "model" ? (t.input_tokens ?? 0) + (t.cache_read_tokens ?? 0) + (t.cache_write_tokens ?? 0) : null,
            tokens_out: t.output_tokens,
            cost_usd: t.cost_usd,
            input: t.kind === "tool" ? t.input_json : null,
            output: t.kind === "tool" ? t.output_json : null,
          }))
        : [],
    });
  } catch (err) {
    return errorResponse(err);
  }
}
