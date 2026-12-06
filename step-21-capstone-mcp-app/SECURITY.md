# Security Architecture — Stockroom Inventory MCP App

## 1. Authentication & Token Audience
- **OAuth 2.1 + PKCE + Dynamic Client Registration** via Better Auth (`AUTH_DB` D1) with Protected Resource Metadata (`/.well-known/oauth-protected-resource`) and Authorization Server Metadata (`/.well-known/oauth-authorization-server`).
- **Strict Audience & Issuer Validation (`src/tenant.ts`)**: Bearer JWTs are verified against the D1 `jwks` table and must match `issuer = baseUrl` and `audience ∈ { baseUrl, baseUrl + "/mcp" }`. Tokens for other services are rejected with `401 Unauthorized`.

## 2. Authorization & Scopes (`src/security.ts`)
Every tool call passes through `checkToolAuthorization(tenant, toolName)`:
- `read:inventory`: `list_inventory`, `get_inventory_kpis`, `open_reorder_form`, `get_purchase_order`, `view_po_draft`, `find_inventory_by_meaning`
- `write:inventory`: `create_purchase_order`, `record_stock_movement`, `add_to_po_draft`, `clear_po_draft`, `submit_po_draft`
- `read:policies`: `search_supplier_terms`
- `read:org`: `list_my_companies`, `get_my_plan`
- `admin:org` (requires `admin` or `owner` role): `receive_purchase_order`, `upgrade_plan`

## 3. Multi-Tenant Data Isolation (Forced RLS + 3NF)
- All PostgreSQL tables (`suppliers`, `inventory_products`, `stock_movements`, `purchase_orders`, `po_items`, `supplier_terms_passages`, `company_settings`, `audit_logs`, `company_billing`) enforce **Row-Level Security (`FORCE ROW LEVEL SECURITY`)**.
- `forTenant()` in `src/inventory.ts` opens a transaction, executes `SET LOCAL ROLE stockroom_app` and `SELECT set_config('app.current_org_id', orgId, true)`, and filters every query by `org_id`.
- `UserState` Durable Objects are keyed `org:<orgId>:user:<userId>`; `CompanyBilling` Durable Objects are keyed `org:<orgId>:billing`.

## 4. Destructive Action Confirmation & Prompt-Injection Defense
- `clear_po_draft` uses `requireDestructiveConfirmation()` with an HMAC-SHA256 sealed `requestState` token (`ELICITATION_HMAC_SECRET`) bound to `(orgId, userId, toolName, argsHash, "CLEAR DRAFT")` and a 10-minute TTL.
- `search_supplier_terms` wraps retrieved passages in `<untrusted_data source="supplier_terms">` via `wrapUntrustedData()` and abstains when cosine similarity falls below threshold.
- `record_stock_movement` rejects any delta that would cause `on_hand < 0`.
- All write tools are rate-limited to **20 calls/minute per user** via `UserState.checkWriteRateLimit()`.

## 5. Billing & Webhook Integrity
- `/webhooks/stripe` verifies the `stripe-signature` HMAC-SHA256 header (`t=...,v1=...`) with replay window protection and deduplicates `event.id` in `stripe_webhook_events`.
- Tool errors are sanitized via `sanitizeErrorForClient()` before returning to MCP clients, while full details go to structured server logs and `audit_logs`.
