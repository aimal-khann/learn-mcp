-- 016: SaaS plans, company billing state, checkout sessions, and Stripe webhook idempotency
CREATE TABLE IF NOT EXISTS billing_plans (
  plan_id TEXT PRIMARY KEY CHECK (plan_id IN ('free', 'pro', 'team')),
  name TEXT NOT NULL,
  monthly_price_cents INTEGER NOT NULL CHECK (monthly_price_cents >= 0),
  monthly_call_limit INTEGER NOT NULL CHECK (monthly_call_limit > 0)
);

INSERT INTO billing_plans (plan_id, name, monthly_price_cents, monthly_call_limit)
VALUES
  ('free', 'Free', 0, 50),
  ('pro', 'Pro', 2900, 1000),
  ('team', 'Team', 9900, 10000)
ON CONFLICT (plan_id) DO UPDATE SET
  name = EXCLUDED.name,
  monthly_price_cents = EXCLUDED.monthly_price_cents,
  monthly_call_limit = EXCLUDED.monthly_call_limit;

CREATE TABLE IF NOT EXISTS company_billing (
  org_id TEXT PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  plan_id TEXT NOT NULL REFERENCES billing_plans(plan_id) DEFAULT 'free',
  status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'canceled')) DEFAULT 'active',
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  last_event_created_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS checkout_sessions (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
  plan_id TEXT NOT NULL REFERENCES billing_plans(plan_id),
  created_by_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'completed', 'expired')) DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, session_id)
);

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  event_id TEXT PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  event_type TEXT NOT NULL,
  event_created_at BIGINT NOT NULL,
  org_id TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

GRANT SELECT ON billing_plans TO stockroom_app;
GRANT SELECT, INSERT, UPDATE ON company_billing, checkout_sessions TO stockroom_app;
GRANT SELECT, INSERT ON stripe_webhook_events TO stockroom_app;
REVOKE TRUNCATE ON billing_plans, company_billing, checkout_sessions, stripe_webhook_events FROM stockroom_app, PUBLIC;

ALTER TABLE company_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_billing FORCE ROW LEVEL SECURITY;

ALTER TABLE checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkout_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_company_billing ON company_billing;
CREATE POLICY tenant_isolation_company_billing ON company_billing
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation_checkout_sessions ON checkout_sessions;
CREATE POLICY tenant_isolation_checkout_sessions ON checkout_sessions
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

