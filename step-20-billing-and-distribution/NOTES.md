https://learn-mcp-step-20.aimal-khan.workers.dev/mcp

# Step 20: Billing and Distribution

## Architecture
- **Plans (`016_billing.sql`, `017_ultra_plan.sql`, Forced RLS):** `free` (`$0/mo`, 50 credits), `pro` (`$29/mo`, 1,000 credits), `ultra` (`$99/mo`, 5,000 credits).
- **Per-Company Metering (`CompanyBilling` Durable Object, `org:<orgId>:billing`):** Strongly consistent monthly counter checked at the start of every tool call; concurrent requests cannot exceed the plan quota.
- **Stripe Checkout & Webhooks (`src/billing.ts`):**
  - `upgrade_plan` (owner/admin only) creates a Checkout session (Stripe Test API when `sk_test_...` is set, or signed test-mode simulator `/test-checkout` otherwise), records `(org_id, session_id)` in Neon, and returns `input_required` URL-mode elicitation + plain link fallback.
  - `POST /webhooks/stripe` verifies `Stripe-Signature` (HMAC-SHA256), resolves `org_id` strictly from server-recorded `checkout_sessions`/`company_billing` (ignoring metadata), deduplicates via `stripe_webhook_events`, and rejects out-of-order older events.
  - `get_my_plan` + `PlanStatus` widget (`ui://stockroom/plan-status.html`, no checkout inside the widget).
  - Run-time cancellation checks stop queued imports and waiting report workflows.
- **Directory Materials:** `DISTRIBUTION.md` (review checklist, privacy policy, terms draft, reviewer test account).

## Tests
- `npm test`: **4 test files** (`billing.test.ts`, `integration.test.ts`, `security.test.ts`, `events.test.ts`).


## Reflection
- **What I learned:** Atomic monthly metering in CompanyBilling DO, URL elicitation to Stripe Checkout outside chat, and HMAC-verified /webhooks/stripe with checkout-session org lookup prevent billing spoofing.
- **What was hard & how I fixed it:** Adding Pro ( / 1k) and Ultra ( / 5k) tiers alongside Stripe Sandbox k_test_ keys and replay/out-of-order webhook guards.
- **What I'll learn next:** Combining everything into a brand-new Stockroom Inventory Capstone MCP App.
