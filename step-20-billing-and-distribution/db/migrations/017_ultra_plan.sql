-- 017: Add 'ultra' plan ($99/mo, 5,000 credits) alongside 'pro' ($29/mo, 1,000 credits)
ALTER TABLE billing_plans DROP CONSTRAINT IF EXISTS billing_plans_plan_id_check;
ALTER TABLE billing_plans
  ADD CONSTRAINT billing_plans_plan_id_check CHECK (plan_id IN ('free', 'pro', 'team', 'ultra'));

INSERT INTO billing_plans (plan_id, name, monthly_price_cents, monthly_call_limit)
VALUES ('ultra', 'Ultra', 9900, 5000)
ON CONFLICT (plan_id) DO UPDATE SET
  name = EXCLUDED.name,
  monthly_price_cents = EXCLUDED.monthly_price_cents,
  monthly_call_limit = EXCLUDED.monthly_call_limit;

