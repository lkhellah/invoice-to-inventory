/** SQLite schema. Applied on open; every statement is idempotent. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS invoices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  filename    TEXT NOT NULL,
  media_type  TEXT NOT NULL,
  file_path   TEXT,
  -- processing -> needs_review -> completed, or failed
  status      TEXT NOT NULL DEFAULT 'processing',
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS line_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id  INTEGER NOT NULL REFERENCES invoices(id),
  line_number INTEGER NOT NULL,
  line_text   TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity    REAL,
  unit        TEXT,
  -- unresolved -> proposed | flagged. The loop guarantees none stay unresolved.
  status      TEXT NOT NULL DEFAULT 'unresolved',
  UNIQUE (invoice_id, line_number)
);

CREATE TABLE IF NOT EXISTS adjustments (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id        INTEGER NOT NULL REFERENCES invoices(id),
  line_item_id      INTEGER NOT NULL REFERENCES line_items(id),
  variation_id      TEXT NOT NULL,
  sku               TEXT NOT NULL,
  item_name         TEXT NOT NULL,
  variation_name    TEXT NOT NULL,
  -- units of stock to add, as the agent proposed it
  quantity          INTEGER NOT NULL,
  unit              TEXT NOT NULL,
  confidence        REAL NOT NULL,
  reasoning         TEXT NOT NULL,
  -- stock in Square when the proposal was made
  count_at_proposal INTEGER,
  -- pending -> approved | rejected -> applying -> applied
  status            TEXT NOT NULL DEFAULT 'pending',
  -- what the owner approved; differs from quantity if they edited it
  approved_quantity INTEGER,
  apply_error       TEXT,
  decided_at        TEXT,
  applied_at        TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS flags (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id    INTEGER NOT NULL REFERENCES invoices(id),
  line_item_id  INTEGER REFERENCES line_items(id),
  line_text     TEXT NOT NULL,
  category      TEXT NOT NULL,
  reason        TEXT NOT NULL,
  -- 'agent' or 'harness' (set by code, e.g. low confidence or step cap)
  source        TEXT NOT NULL DEFAULT 'agent',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id    INTEGER NOT NULL REFERENCES invoices(id),
  model         TEXT NOT NULL,
  -- running -> completed | max_steps | failed
  status        TEXT NOT NULL DEFAULT 'running',
  steps         INTEGER NOT NULL DEFAULT 0,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd      REAL NOT NULL DEFAULT 0,
  latency_ms    INTEGER,
  error         TEXT,
  summary       TEXT,
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT
);

-- One row per model call and per tool call.
CREATE TABLE IF NOT EXISTS trace_events (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id             INTEGER NOT NULL REFERENCES agent_runs(id),
  step               INTEGER NOT NULL,
  kind               TEXT NOT NULL,   -- 'model' | 'tool'
  name               TEXT NOT NULL,   -- model id or tool name
  input_json         TEXT NOT NULL,
  output_json        TEXT NOT NULL,
  is_error           INTEGER NOT NULL DEFAULT 0,
  latency_ms         INTEGER NOT NULL,
  input_tokens       INTEGER,
  output_tokens      INTEGER,
  cache_read_tokens  INTEGER,
  cache_write_tokens INTEGER,
  cost_usd           REAL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_line_items_invoice ON line_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_adjustments_invoice ON adjustments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_flags_invoice ON flags(invoice_id);
CREATE INDEX IF NOT EXISTS idx_trace_run ON trace_events(run_id);
`;
