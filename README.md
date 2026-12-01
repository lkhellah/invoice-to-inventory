# Invoice to Inventory

A cafe owner uploads a photo or PDF of a supplier invoice. An LLM agent reads it, matches each line to the cafe's Square catalog, converts supplier units into stock units, and drafts inventory updates. **Nothing changes in Square until the owner approves a line.**

Built with TypeScript, Next.js, SQLite, the Square sandbox and Claude Sonnet 5.5 with tool use. Everything runs locally.

## What it does

1. **Upload** a supplier invoice (PDF, PNG, JPEG).
2. **The agent** reads it with vision, searches the Square catalog, and for each line either proposes a stock increase or flags the line for a person. Supplier invoices are messy, so the agent handles abbreviations (`H&H QT`), typos (`Vanila Syrup`), case packs (`2 CS of 12` becomes 24 cartons), duplicate lines, backorders and items the cafe does not stock.
3. **The owner reviews** each proposal: item, current count → new count, confidence and the agent's reasoning. They can approve, edit the quantity, or reject, line by line.
4. **Only approved lines** are sent to Square's inventory batch-change API.

https://github.com/user-attachments/assets/656da815-37ea-4306-ab0d-958784e03fba

The 85-second demo above (also in the repo as [demo.mp4](demo.mp4)) is a real recording of the app: a handwritten-edit invoice is uploaded, the agent runs, one quantity is edited, three lines are approved and applied to the Square sandbox, and the new counts are read back from Square. The wait for the agent is sped up 4× and labelled. `npm run demo` re-records it (see `scripts/record-demo.ts`).

![The approval page: three proposed stock updates with confidence and reasoning, and two lines flagged for the owner](docs/approval-page.png)

The approval page for a marked-up delivery invoice (`evals/invoices/14-handwritten-short.jpg`). The agent proposed three lines, including one where a pen correction reduced 3 cases to 2, and flagged two: a refused delivery and an unexplained handwritten quantity increase.

## Architecture

```mermaid
flowchart LR
  owner([Cafe owner])

  subgraph web [Next.js app, local]
    upload[Upload page]
    review[Approval page]
    api[API routes]
  end

  subgraph agent [Agent loop]
    loop[runAgent<br/>step cap, tracing, completeness check]
    tools[Tools<br/>record_line_items · search_catalog · get_inventory<br/>propose_adjustment · flag_unmatched]
  end

  claude[(Claude Sonnet 5.5)]
  db[(SQLite<br/>invoices · line_items · adjustments<br/>flags · agent_runs · trace_events)]
  square[(Square sandbox<br/>Catalog + Inventory)]
  approval[Approval logic<br/>decide · applyApproved]

  owner --> upload --> api --> loop
  loop <-->|messages + tool calls| claude
  loop --> tools
  tools -->|read only| square
  tools -->|PENDING rows, flags| db
  loop -->|every model and tool call| db
  owner --> review --> api --> approval
  approval -->|status changes| db
  approval ==>|approved lines only| square
```

The thick arrow is the only write path to Square. The agent's tools can read the catalog and stock counts but have no way to change them.

| Path | What lives there |
|---|---|
| `src/agent/` | The loop (`loop.ts`), tools (`tools.ts`), fuzzy catalog search (`search.ts`), system prompt, pricing |
| `src/approval/` | Owner decisions and the Square apply step |
| `src/square/` | Sandbox-only client, the `CatalogPort` adapter for Square, and an in-memory fake |
| `src/db/` | SQLite schema and all SQL (`store.ts`) |
| `app/` | Upload page, approval page, API routes |
| `seed/`, `scripts/seed-square.ts` | The cafe catalog and the script that loads it into the sandbox |
| `evals/`, `scripts/run-evals.ts` | 20 sample invoices in two sets, expected outcomes, and the eval runner |
| `tests/` | Unit tests for tools, search, loop, approval and scoring |

## How the agent loop works

`runAgent` in [`src/agent/loop.ts`](src/agent/loop.ts) is a hand-written loop over the Messages API, about 150 lines:

1. Send the invoice as a `document` (PDF) or `image` block, plus the tool definitions.
2. Claude replies with tool calls. Each one is executed and its result is sent back. Tool failures, including Square outages, come back as `is_error` results so the model can retry or flag the line; they never crash the run.
3. Repeat until Claude stops calling tools, or the step cap (12 model calls) is reached.

A typical invoice takes three model calls: read the invoice and search for every line in parallel, propose or flag every line in parallel, then summarise.

### Tools

| Tool | What it does |
|---|---|
| `record_line_items(lines)` | Records the product lines read from the invoice. Gives the loop a checklist to verify against. |
| `search_catalog(query)` | Returns candidate variations with IDs, SKU and a match score. Typo-tolerant. |
| `get_inventory(variation_ids)` | Current in-stock counts from Square. |
| `propose_adjustment(line_number, variation_id, quantity, unit, confidence, reasoning)` | Saves a `pending` row in SQLite. Does not call Square. |
| `flag_unmatched(line_number, line_text, category, reason)` | Hands a line to the owner instead of guessing. |

`record_line_items` is an addition to the original four-tool design. Without it the loop cannot tell whether the agent skipped a line.

### Guardrails enforced in code, not in the prompt

- **Low confidence is never a proposal.** `propose_adjustment` with confidence below 0.8 is stored as a flag.
- **No double counting.** A second proposal for the same variation on one invoice is stored as a "possible duplicate" flag.
- **No invented items.** A `variation_id` that is not in the catalog is rejected, as is a zero, negative or fractional quantity.
- **No dropped lines.** When the agent says it is done, the loop checks that every recorded line was proposed or flagged. It nudges the agent once; anything still open is flagged by the harness. The same happens if the step cap is hit or the run fails part-way.
- **Step cap.** At most 12 model calls per invoice.

### Tracing

Every model call and every tool call is a row in `trace_events`: inputs, outputs, latency, token counts (including cache reads and writes) and cost. The invoice file's bytes are replaced with a length marker so the table stays small. Per-run totals are in `agent_runs`. The approval page shows the trace for each invoice, and you can query it directly:

```bash
sqlite3 data/app.db "select step, kind, name, latency_ms, cost_usd from trace_events where run_id = 1"
```

### Model settings

- Model: `claude-sonnet-5-5` with adaptive thinking at `medium` effort.
- All tools use `strict: true`, so tool inputs always match their schema.
- Prompt caching is on. The invoice, tools and system prompt are cached after the first call, so later steps in a run read them at a tenth of the input price.
- Server-side refusal fallback is enabled, so a false-positive safety decline is retried on a fallback model instead of failing the invoice. This uses the beta Messages endpoint.

## Human approval

- The approval page lists each proposed change with the item, current → new count (read live from Square), confidence, the agent's reasoning and the original invoice line.
- Per line the owner can **Approve**, **edit the quantity** then approve, or **Reject**. Decisions can be undone until they are applied.
- **Apply approved to Square** sends one batch of inventory adjustments. Pending and rejected lines are never sent.
- Changes are sent as relative adjustments (`+24`), not absolute counts, so a sale that happened between the proposal and the approval is not overwritten.
- **A line cannot be applied twice.** Rows are claimed atomically (`approved → applying`) before the Square call, and the Square idempotency key is derived from the rows being sent, so a double click does nothing and a retry after a timeout cannot add the stock a second time (Square rejects the retry; the lines stay approved with the error shown).
- If Square rejects the batch, the rows go back to `approved` with the error shown, and nothing is marked applied.

## Eval results

`npm run evals` runs the agent on two sets of 10 invoices and compares what it saved with the expected outcome for each. Expected adjustments are keyed by SKU, with quantities in stock units. The sets are reported separately, and every invoice was run 3 times so that a failure that only happens sometimes still shows up.

- **Easy set** (`evals/dataset.ts`): clean invoices with everyday messiness such as abbreviations, typos, case packs, one duplicate line and items the cafe does not stock.
- **Hard set** (`evals/dataset-hard.ts`): 3 phone photos (skew, blur, low light), 2 with handwritten corrections, 2 with lines that fit two or three catalog items, 1 two-page invoice, 1 with odd pack sizes, 1 with a credit line.

How to read the numbers:

- **Match accuracy**: of the lines that should map to a catalog item, how many got the right SKU.
- **Quantity accuracy**: how many of those also got the right quantity after unit conversion.
- **Correctly flagged**: of the lines that should not be proposed, how many were flagged.
- **Wrong proposals**: SKUs proposed that should not have been. This is the failure the design is built to prevent.

### Easy set

**Easy set: clean invoices with everyday messiness.** Model `claude-sonnet-5-5`, catalog: live Square sandbox (50 variations), 10 invoices x 3 trial(s), 2026-11-28.

| Metric | Result |
|---|---|
| Line-item match accuracy | 100% (111/111) |
| Quantity accuracy (of all matchable lines) | 100% (111/111) |
| Unmatched lines correctly flagged | 100% (18/18) |
| Flag category correct | 100% (18/18) |
| Wrong proposals (silent guesses) | 0 |
| Runs fully correct | 100% (30/30) |
| Runs completed without error | 100% (30/30) |
| Avg latency per invoice | 11.4s |
| Avg cost per invoice | $0.0320 |
| Avg model calls per invoice | 3.0 |

| Invoice | Tests | Matched | Quantity | Flagged | Wrong proposals | Fully correct | Avg latency | Avg cost |
|---|---|---|---|---|---|---|---|---|
| 01-dairy-clean | Baseline: abbreviations, units already match stock units | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 10.5s | $0.0366 |
| 02-altmilk-cases | Case packs: cases of 12 cartons to single cartons | 9/9 | 9/9 | 0/0 | 0 | 3/3 runs | 8.9s | $0.0224 |
| 03-roaster | Size variations (12 oz vs 5 lb), '#' for pounds, case of 6 retail bags | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 10.5s | $0.0360 |
| 04-syrups-typos | Typos and abbreviations; sugar-free vs regular vanilla | 15/15 | 15/15 | 0/0 | 0 | 3/3 runs | 13.0s | $0.0350 |
| 05-paper-conversions | Unit conversion: cases of loose count to sleeves and packs | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 11.6s | $0.0298 |
| 06-duplicate-line | Duplicate line: the same oat milk line printed twice | 9/9 | 9/9 | 3/3 | 0 | 3/3 runs | 10.5s | $0.0270 |
| 07-bakery-not-in-catalog | Item not in catalog (almond danish); dozens to each; loaf vs slice | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 11.5s | $0.0343 |
| 08-ambiguous-size | Ambiguous line: vanilla syrup with no bottle size (750 ml or 1 L?) | 9/9 | 9/9 | 3/3 | 0 | 3/3 runs | 10.4s | $0.0281 |
| 09-broadline-photo | Photo input; conversions; a non-catalog supply item; fee lines to ignore | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 13.2s | $0.0345 |
| 10-backorder-photo | Photo input; ordered vs shipped; a backordered line; matcha powder is not in the catalog | 9/9 | 9/9 | 6/6 | 0 | 3/3 runs | 13.4s | $0.0361 |

### Hard set

**Hard set: photos, handwriting, ambiguity, multi-page, odd packs, credits.** Model `claude-sonnet-5-5`, catalog: live Square sandbox (50 variations), 10 invoices x 3 trial(s), 2026-11-28.

| Metric | Result |
|---|---|
| Line-item match accuracy | 97% (155/159) |
| Quantity accuracy (of all matchable lines) | 97% (155/159) |
| Unmatched lines correctly flagged | 100% (45/45) |
| Flag category correct | 100% (45/45) |
| Wrong proposals (silent guesses) | 0 |
| Runs fully correct | 87% (26/30) |
| Runs completed without error | 100% (30/30) |
| Avg latency per invoice | 17.4s |
| Avg cost per invoice | $0.0502 |
| Avg model calls per invoice | 3.0 |

| Invoice | Tests | Matched | Quantity | Flagged | Wrong proposals | Fully correct | Avg latency | Avg cost |
|---|---|---|---|---|---|---|---|---|
| 11-photo-skew | Phone photo: perspective skew and a shadow; case packs; butter is not stocked | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 12.7s | $0.0418 |
| 12-photo-blur | Phone photo: out of focus, tilted, monospace print; 12 oz vs 5 lb; filters not stocked | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 13.9s | $0.0391 |
| 13-photo-lowlight | Phone photo: dim, noisy, heavy shadow; dense numbers (8/12/16 oz, 1000/CS); napkins not stocked | 15/15 | 15/15 | 3/3 | 0 | 3/3 runs | 16.0s | $0.0408 |
| 14-handwritten-short | Handwritten: quantities corrected in pen (3 to 2, 4 to 5) and one line struck out as refused | 9/12 | 9/12 | 3/3 | 0 | 0/3 runs | 15.0s | $0.0365 |
| 15-handwritten-unit | Handwritten: unit corrected in pen (EA to CS), quantities reduced for breakage and a short count | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 14.9s | $0.0462 |
| 16-ambiguous-pairs | Ambiguous: 'MILK GALLON' (whole or 2%), 'CROISSANT' (butter or chocolate); oat milk in a size not stocked | 6/6 | 6/6 | 9/9 | 0 | 3/3 runs | 13.2s | $0.0328 |
| 17-ambiguous-sizes | Ambiguous: lids and cold cups with no size (2 and 3 catalog sizes fit); a 500/CS pack next to them | 9/9 | 9/9 | 6/6 | 0 | 3/3 runs | 13.9s | $0.0427 |
| 18-multipage | Two pages, 20 lines: a duplicate that repeats across the page break, one item not stocked, a page subtotal to ignore | 54/54 | 54/54 | 6/6 | 0 | 3/3 runs | 39.3s | $0.1258 |
| 19-odd-packs | Odd packs: 4/1 GAL, 6/CS, 600/CS, 500/CS, half a case, 6-packs; one that does not divide evenly; two near-miss sizes | 17/18 | 17/18 | 9/9 | 0 | 2/3 runs | 24.4s | $0.0645 |
| 20-credit-return | Credit: a return line with negative quantity sits among normal lines and must not add stock | 9/9 | 9/9 | 3/3 | 0 | 3/3 runs | 11.0s | $0.0321 |

### Where it fails

Across 60 runs the agent never proposed a wrong item or a wrong quantity. Both failure cases are the agent flagging a line that the dataset says it should have proposed, so the cost is the owner's time, not a wrong stock count.

1. **Unexplained pen increase, 3 of 3 runs (invoice 14).** The printed quantity 4 is crossed out and 5 is written in, with no note. The agent read the 5 correctly but flagged the line, reasoning that the printed total still matches 4 and nobody explained the change. On the same page it accepted a pen reduction that had a note ("short 1 cs"). The prompt has no rule for pen corrections, so the agent made one up, and its rule is more cautious than the dataset's ("pen overrides print").
2. **Half a case, 1 of 3 runs (invoice 19).** `0.5 CS` of a 12-pack is 6 bottles. The agent got the arithmetic right every time, but it proposed the line at confidence 0.82 and 0.85 in two runs and flagged it as low confidence in the third. A proposal that sits on the 0.8 threshold flips between runs.

What did not break it: the three degraded photos, the pen-corrected unit (EA to CS), every ambiguous line, the duplicate across a page break, the credit line and the near-miss sizes (64 oz oat milk, 2 lb espresso, pint half & half) were all handled correctly in all runs. The synthetic photo degradation is evidently not harsh enough to cause a misread, so this set does not yet show where reading the image fails.

### What could fix them

- **Let a flag carry a suggestion.** Today a flag is a dead end: the owner has to go and edit Square by hand. If `flag_unmatched` could include a suggested item and quantity, the approval page could offer "accept suggestion", and an over-cautious flag would cost one click. This addresses both failures without making the agent less careful.
- **State the pen-correction policy in the prompt.** For example: pen corrections reflect what arrived and override print; flag only if the handwriting is unreadable. That should fix case 1, but it is a product decision whether an unexplained over-delivery should go straight to a proposal.
- **Stop relying on a self-reported number near a threshold.** Have the agent report case count and pack size as structured fields and compute the quantity in code, and replace the 0-1 confidence with a small set of reasons to flag. That removes the run-to-run flip in case 2.
- **Make the set harder still.** Real phone photos, creased or partly covered pages, fully handwritten delivery notes, and harsher blur until misreads appear.

### Notes on cost and catalog

- The two-page invoice (20 lines) took 39 seconds and about $0.13, three to four times a one-page invoice, still in three model calls.
- Cost depends on prompt-cache warmth, so the same invoice can vary by up to about a cent between runs.
- The live sandbox used here also contained 10 unrelated items left over from another project, including a drink called "Matcha" and an item called "Cookie". The agent still flagged "Matcha powder 1 lb" as not in the catalog and matched "Choc chip cookie" to the right item. `npm run evals -- --catalog=seed` runs against a clean in-memory copy of the seed catalog instead.

## How to run it

Requirements: Node 22+, a [Square developer account](https://developer.squareup.com/) (free) and an Anthropic API key. The sample invoices are included in the repo. Regenerating them needs macOS (`sips` and the Bradley Hand font) and Python 3 with Pillow and numpy for the photo effects.

```bash
npm install
cp .env.example .env        # then fill in the two keys below
```

| Variable | Where to get it |
|---|---|
| `SQUARE_SANDBOX_ACCESS_TOKEN` | Square Developer Dashboard → your app → Sandbox credentials |
| `ANTHROPIC_API_KEY` | console.anthropic.com |

```bash
npm run seed:square     # load the cafe catalog into the Square sandbox and reset stock
npm run dev             # http://localhost:3000
```

Upload any file from `evals/invoices/`, review the proposals, approve some and apply.

Other commands:

```bash
npm test                          # 71 unit tests, no network or keys needed
npm run typecheck
npm run evals                     # both sets against the live sandbox catalog (about 80 cents)
npm run evals -- --set=hard       # one set
npm run evals -- --trials=3       # repeat each invoice to catch flaky failures
npm run evals -- --catalog=seed   # use an in-memory copy of the seed catalog
npm run evals -- --only=14        # one invoice

npm run demo                      # re-record demo.mp4 (app must be running via build + start; writes to the sandbox)
npm run invoices                  # regenerate the sample invoices
npm run seed:square -- --dry      # print what the seed would send
```

**Secrets** live in `.env`, which is gitignored. `.env.example` lists the variables with no values.

**Sandbox only.** The Square client is created in one place (`src/square/client.ts`) with the sandbox host hard-coded. There is no setting that points it at production.

## Design tradeoffs

**Why human approval.** Inventory counts drive reordering and what the till will sell. An agent that reads a blurry "12/CS" as "72/CS" would silently corrupt them, and nobody would notice until a stock-out. The cost of a review is a few seconds per invoice; the cost of an unnoticed bad write is much higher. So the agent only ever drafts, and the code is structured so that this is a property of the system and not a promise in a prompt: the tools have no write access to Square, and the single write path sits behind an explicit owner action.

**Why an agent loop and not a fixed pipeline.** A fixed pipeline (extract lines → look up each → convert → write) works when every line needs the same steps. Invoice lines do not. A line with a typo needs a second search with different words. `SF Vanilla` needs the abbreviation expanded before searching. A syrup with no bottle size needs the agent to notice that two variations fit and stop. A duplicate line only makes sense in the context of the other lines. Letting the model decide which tool to call next, and how many times, handles these without a branch for each case. The loop is kept on a short lead where it matters: a step cap, guardrails in the tools, and a completeness check.

**Where a pipeline would be better.** If invoices came as structured data (EDI, or one supplier's fixed CSV), a deterministic parser plus a SKU mapping table would be cheaper, faster and fully predictable. The agent earns its cost on unstructured input from many suppliers.

**Fuzzy search runs locally, not through Square's search API.** Square's text search is prefix-based, so `vanila` finds nothing. A cafe catalog is tens of items, so the app loads it once (cached for 60 seconds) and ranks it in memory with typo tolerance. This would not scale to a catalog of tens of thousands of items; that would need a real search index.

**Confidence is self-reported.** The 0.8 threshold relies on the model's own estimate, which is not calibrated. It is one guard among several, and the reason the structural guards (duplicate detection, ID validation, completeness check) do not depend on it.

**Tools run one at a time within a turn.** The model requests several tool calls in parallel, but they are executed sequentially because duplicate detection depends on order. The calls are local and fast, so this costs milliseconds.

**SQLite and a background promise.** The agent run is started in the request handler and not awaited; the page polls until it finishes. That is fine for a single local process. A deployed version would need a job queue and a hosted database.

## Known limitations

- The eval sets are synthetic: 20 generated invoices. The "photos" are rendered pages degraded in software, and the handwriting is a script font, so neither is as hard as the real thing.
- Three trials per invoice is enough to spot a flaky case, not to put a tight confidence interval on a rate.
- A flagged line is a dead end in the UI: the owner has to update Square by hand (see "What could fix them").
- One location, receiving stock only. No returns, credits or transfers.
- No authentication on the web app; it is meant to run on your own machine.
- A supplier-item → SKU memory (learned from approved lines) would make repeat invoices cheaper and more consistent.
