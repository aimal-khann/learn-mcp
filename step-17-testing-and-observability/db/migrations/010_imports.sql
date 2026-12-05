-- 010: Bulk order imports tracking, row errors, and idempotency key on orders
CREATE TABLE IF NOT EXISTS imports (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  import_id TEXT NOT NULL CHECK (length(trim(import_id)) > 0),
  created_by_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'refused')),
  total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
  rows_done INTEGER NOT NULL DEFAULT 0 CHECK (rows_done >= 0),
  rows_failed INTEGER NOT NULL DEFAULT 0 CHECK (rows_failed >= 0),
  refusal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE IF NOT EXISTS import_row_errors (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  import_id TEXT NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  reason TEXT NOT NULL,
  raw_row TEXT NOT NULL,
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id) REFERENCES imports (org_id, import_id) ON DELETE CASCADE
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS import_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_org_import_key
  ON orders (org_id, import_key)
  WHERE import_key IS NOT NULL;

GRANT SELECT, INSERT, UPDATE ON imports, import_row_errors TO stockroom_app;
REVOKE TRUNCATE ON imports, import_row_errors FROM stockroom_app, PUBLIC;

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;

ALTER TABLE import_row_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_row_errors FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_imports ON imports;
CREATE POLICY tenant_isolation_imports ON imports
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation_import_row_errors ON import_row_errors;
CREATE POLICY tenant_isolation_import_row_errors ON import_row_errors
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

