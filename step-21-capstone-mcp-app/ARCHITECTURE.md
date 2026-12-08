# Architecture Boundaries — Stockroom Inventory MCP App

## Layer Boundaries
1. **Widgets (`widgets/*.tsx`)**: Client-side React UI bundled via `esbuild` into `src/generated-widgets.ts`. Must use `@modelcontextprotocol/ext-apps/react` (`useApp`, `useHostStyles`) only — **never** `window.openai`, direct DB drivers, or server secrets.
2. **MCP Server & Auth (`src/index.ts`, `src/tenant.ts`, `src/auth.ts`)**: Verifies OAuth 2.1 JWTs/opaque tokens against D1 `AUTH_DB` (`jwks` + `member` + `organization`) on every request and wraps every tool with `enforcePlanAndUsage()`, `checkToolAuthorization()`, `logToolCall()`, and `recordAuditLog()`.
3. **Domain Data (`src/inventory.ts`, `src/retrieval.ts`)**: All PostgreSQL queries run inside `forTenant()` (`SET LOCAL ROLE stockroom_app` + `set_config('app.current_org_id', orgId, true)`), enforced by `FORCE ROW LEVEL SECURITY`.
4. **Durable Objects (`src/user-state.ts`, `src/company-billing.ts`)**: Keyed strictly by `org:<orgId>:user:<userId>` and `org:<orgId>:billing` from verified `TenantContext`.
5. **Billing & Webhooks (`src/billing.ts`)**: Verifies Stripe `stripe-signature` HMAC-SHA256 and resolves `org_id` exclusively from server-recorded `checkout_sessions`.

## Automated Boundary Check
Run `bash scripts/check-architecture.sh` to verify:
- No widget imports `src/`, `postgres`, `stripe`, or `window.openai`.
- No source file contains hardcoded secrets.
- `FORCE ROW LEVEL SECURITY` is enforced in `db/migrations/001_inventory_schema.sql`.

