-- 015: Tenant-scoped security audit log (no secrets or full PII)
CREATE TABLE IF NOT EXISTS audit_logs (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  audit_id TEXT NOT NULL CHECK (length(trim(audit_id)) > 0),
  user_id TEXT NOT NULL CHECK (length(trim(user_id)) > 0),
  tool_name TEXT NOT NULL CHECK (length(trim(tool_name)) > 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'confirmation_required', 'error')),
  detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, audit_id)
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON audit_logs (org_id, created_at DESC);

GRANT SELECT, INSERT ON audit_logs TO stockroom_app;
REVOKE TRUNCATE ON audit_logs FROM stockroom_app, PUBLIC;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_audit_logs ON audit_logs;
CREATE POLICY tenant_isolation_audit_logs ON audit_logs
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

