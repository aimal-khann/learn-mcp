-- 013: Domain events log (deduplicated by org_id + event_id) and per-company user subscriptions
CREATE TABLE IF NOT EXISTS domain_events (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  event_id TEXT NOT NULL CHECK (length(trim(event_id)) > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('order.created', 'sales.threshold_reached')),
  payload_json JSONB NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, event_id)
);

CREATE TABLE IF NOT EXISTS event_subscriptions (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  user_id TEXT NOT NULL CHECK (length(trim(user_id)) > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('order.created', 'sales.threshold_reached')),
  webhook_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, user_id, event_type)
);

GRANT SELECT, INSERT, DELETE ON domain_events, event_subscriptions TO stockroom_app;
REVOKE TRUNCATE ON domain_events, event_subscriptions FROM stockroom_app, PUBLIC;

ALTER TABLE domain_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE domain_events FORCE ROW LEVEL SECURITY;

ALTER TABLE event_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_domain_events ON domain_events;
CREATE POLICY tenant_isolation_domain_events ON domain_events
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation_event_subscriptions ON event_subscriptions;
CREATE POLICY tenant_isolation_event_subscriptions ON event_subscriptions
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

