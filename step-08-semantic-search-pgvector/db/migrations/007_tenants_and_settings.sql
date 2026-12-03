-- 007: Tenant registry + per-company settings with Forced RLS
CREATE TABLE IF NOT EXISTS tenants (
  org_id TEXT PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  tier TEXT NOT NULL DEFAULT 'shared' CHECK (tier IN ('shared', 'enterprise')),
  db_binding TEXT NOT NULL DEFAULT 'HYPERDRIVE' CHECK (db_binding IN ('HYPERDRIVE', 'HYPERDRIVE_ENTERPRISE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS company_settings (
  org_id TEXT PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (length(trim(currency)) BETWEEN 3 AND 6),
  fiscal_year_start_month INTEGER NOT NULL DEFAULT 1 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  sales_threshold NUMERIC(12, 2) NOT NULL DEFAULT 1000.00 CHECK (sales_threshold >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE ON tenants, company_settings TO stockroom_app;
REVOKE TRUNCATE ON tenants, company_settings FROM stockroom_app, PUBLIC;

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_company_settings ON company_settings;
CREATE POLICY tenant_isolation_company_settings ON company_settings
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

