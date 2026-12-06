-- 001: Stockroom Inventory 3NF Schema + pgvector + Billing + Audit Logs + Forced RLS
CREATE EXTENSION IF NOT EXISTS vector;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
    CREATE ROLE stockroom_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO stockroom_app;

CREATE TABLE IF NOT EXISTS suppliers (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  supplier_id TEXT NOT NULL CHECK (length(trim(supplier_id)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email TEXT NOT NULL,
  lead_time_days INTEGER NOT NULL CHECK (lead_time_days > 0),
  payment_terms TEXT NOT NULL DEFAULT 'Net 15',
  PRIMARY KEY (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS inventory_products (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  sku TEXT NOT NULL CHECK (length(trim(sku)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  category TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  unit_cost NUMERIC(10, 2) NOT NULL CHECK (unit_cost >= 0),
  on_hand INTEGER NOT NULL CHECK (on_hand >= 0),
  reorder_point INTEGER NOT NULL CHECK (reorder_point >= 0),
  description TEXT NOT NULL DEFAULT '',
  embedding vector(1024),
  PRIMARY KEY (org_id, sku),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  movement_id TEXT NOT NULL CHECK (length(trim(movement_id)) > 0),
  sku TEXT NOT NULL,
  delta_qty INTEGER NOT NULL CHECK (delta_qty <> 0),
  reason TEXT NOT NULL CHECK (reason IN ('sale', 'restock', 'adjustment')),
  note TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, movement_id),
  FOREIGN KEY (org_id, sku) REFERENCES inventory_products (org_id, sku)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  po_id TEXT NOT NULL CHECK (length(trim(po_id)) > 0),
  supplier_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'received', 'cancelled')) DEFAULT 'submitted',
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, po_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS po_items (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  po_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  sku TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost NUMERIC(10, 2) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (org_id, po_id, line_number),
  FOREIGN KEY (org_id, po_id) REFERENCES purchase_orders (org_id, po_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, sku) REFERENCES inventory_products (org_id, sku)
);

CREATE TABLE IF NOT EXISTS supplier_terms_passages (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  document_id TEXT NOT NULL,
  title TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  content TEXT NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line_number)
);

CREATE TABLE IF NOT EXISTS company_settings (
  org_id TEXT PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  low_stock_alert_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  audit_id TEXT NOT NULL CHECK (length(trim(audit_id)) > 0),
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'confirmation_required', 'error')),
  detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, audit_id)
);

CREATE TABLE IF NOT EXISTS billing_plans (
  plan_id TEXT PRIMARY KEY CHECK (plan_id IN ('free', 'pro', 'ultra')),
  name TEXT NOT NULL,
  monthly_price_cents INTEGER NOT NULL CHECK (monthly_price_cents >= 0),
  monthly_call_limit INTEGER NOT NULL CHECK (monthly_call_limit > 0)
);

INSERT INTO billing_plans (plan_id, name, monthly_price_cents, monthly_call_limit)
VALUES
  ('free', 'Free', 0, 50),
  ('pro', 'Pro', 2900, 1000),
  ('ultra', 'Ultra', 9900, 5000)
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
GRANT SELECT, INSERT ON stripe_webhook_events TO stockroom_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  suppliers, inventory_products, stock_movements, purchase_orders, po_items,
  supplier_terms_passages, company_settings, audit_logs, company_billing, checkout_sessions
  TO stockroom_app;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM stockroom_app, PUBLIC;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'suppliers', 'inventory_products', 'stock_movements', 'purchase_orders',
    'po_items', 'supplier_terms_passages', 'company_settings', 'audit_logs',
    'company_billing', 'checkout_sessions'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_iso_%I ON %I', t, t);
    EXECUTE format(
      'CREATE POLICY tenant_iso_%I ON %I USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      t, t
    );
  END LOOP;
END $$;

