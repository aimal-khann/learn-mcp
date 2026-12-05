-- 009: Per-company playbook settings with Forced RLS
CREATE TABLE IF NOT EXISTS company_playbooks (
  org_id TEXT PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  monthly_target NUMERIC(12, 2) NOT NULL DEFAULT 2500.00 CHECK (monthly_target >= 0),
  focus_product_terms TEXT NOT NULL DEFAULT 'Basmati Rice 25kg, Arabica Coffee 1kg' CHECK (length(focus_product_terms) <= 240),
  signoff_steps TEXT NOT NULL DEFAULT 'Sales Manager reviews >$500 orders; Finance approves Net 15 terms.' CHECK (length(signoff_steps) <= 300),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE ON company_playbooks TO stockroom_app;
REVOKE TRUNCATE ON company_playbooks FROM stockroom_app, PUBLIC;

ALTER TABLE company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_playbooks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_company_playbooks ON company_playbooks;
CREATE POLICY tenant_isolation_company_playbooks ON company_playbooks
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

