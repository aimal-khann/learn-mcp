-- 011: Year-end sales reports table for durable Cloudflare Workflows with Forced RLS
CREATE TABLE IF NOT EXISTS reports (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  report_id TEXT NOT NULL CHECK (length(trim(report_id)) > 0),
  year INTEGER NOT NULL CHECK (year >= 2000 AND year <= 2100),
  created_by_user_id TEXT NOT NULL,
  approved_by_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (
    status IN ('running', 'awaiting_approval', 'published', 'refused', 'failed')
  ),
  current_step TEXT NOT NULL DEFAULT 'queued',
  summary_json JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  PRIMARY KEY (org_id, report_id)
);

GRANT SELECT, INSERT, UPDATE ON reports TO stockroom_app;
REVOKE TRUNCATE ON reports FROM stockroom_app, PUBLIC;

ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_reports ON reports;
CREATE POLICY tenant_isolation_reports ON reports
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

