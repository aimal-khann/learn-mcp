# Security & Threat Model — Stockroom MCP Server (Step 16)

## 1. System Overview & Assets
This Worker (`learn-mcp-step-16`) exposes a multi-tenant remote MCP server (`/mcp`) for Stockroom's customers across Claude and ChatGPT, backed by:
- **Identity & OAuth:** Better Auth (`@better-auth/mcp`, `organization`, `jwt`) + Cloudflare D1 (`AUTH_DB`).
- **Business Data & Retrieval:** Neon Postgres with Forced Row-Level Security (`app.tenant_id`), `pgvector` embeddings (`@cf/baai/bge-m3`).
- **Stateful & Async Services:** `UserState` Durable Objects (`org:<orgId>:user:<userId>`), Cloudflare Queues (`order-imports`, `order-events`), Cloudflare Workflows (`GenerateSalesReportWorkflow`), MCP Tasks, and MCP Apps (`ui://` React widgets).

**Critical Assets:**
1. **Tenant Isolation Boundary:** Orders, customers, sales summaries, policy documents, playbooks, reports, and events per `org_id`.
2. **OAuth Tokens & Signing Keys:** `BETTER_AUTH_SECRET`, `ELICITATION_HMAC_SECRET`, `DATABASE_URL`, and D1 `jwks` keys.
3. **Write & Admin Authority:** `create_order`, `submit_draft`, `clear_draft`, `remove_member`, `invite_member`, `update_company_settings`, `update_company_playbook`, `add_policy_document`, `bulk_import_orders`, `approve_report`, `cancel_task`, `subscribe_events`.
4. **Model & Widget Integrity:** Tool outputs, policy passages, CSV import rows, event payloads, and `ui://` iframe rendering.

## 2. Attackers & Entry Points
- **External Unauthenticated / Wrong-Audience Caller:** Sends forged, expired, or stolen tokens issued for another MCP server/audience to `/mcp`.
- **Malicious or Compromised Tenant Member:** Authenticated member in Company A attempting cross-tenant access (guessed `orderId`, `taskId`, `importId`, `note` URI, `orgId` injection) or privilege escalation to admin-only tools.
- **Removed / Demoted User Mid-Flight:** User removed or demoted in D1 while a Queue batch, Workflow approval, `input_required` Task, or Event subscription is still in flight.
- **Indirect Prompt Injection (LLM01):** Attacker embeds instructions inside database records (order notes, customer names, policy documents), CSV rows, or event payloads to trick the model into calling write tools or exfiltrating data.
- **Replay / Tampering on Stateless Confirmations:** Attacker intercepts or replays `requestState` / confirmation tokens across users, companies, tools, or expired windows.
- **Resource Exhaustion / Abuse:** High-frequency write/admin/search calls or oversized payloads.

## 3. Ranked Risks, Mitigations & Proof Tests

| Rank | Risk | Mitigation | Proof Test (`tests/security.test.ts`) |
| --- | --- | --- | --- |
| **1** | **Wrong-Audience / Invalid Token Replay** | Strict JWT verification in `src/tenant.ts`: checks signature against D1 `jwks`, `issuer`, `aud` (must match `${baseUrl}/mcp` or `${baseUrl}` when present; rejects tokens minted for another audience), and `exp`. No token passthrough to downstream services. | `rejects tokens minted for another audience or invalid issuer` |
| **2** | **Cross-Tenant Data / State Leakage** | `orgId` resolved strictly from verified token + live D1 `member` lookup; Forced RLS on all Neon tables; `tenantKey()` / `tenantObjectName()` / `TenantEnvelope` enforced everywhere. | `blocks cross-tenant access across orders, tasks, events, and DOs` |
| **3** | **Unconfirmed Destructive / Irreversible Actions** | Form-mode elicitation (`input_required` + `requestState`) and two-call sealed confirmation fallback (`confirmDestructiveAction`) for `remove_member`, `clear_draft`, and `cancel_task`. `requestState` is HMAC-SHA256 signed with `ELICITATION_HMAC_SECRET`, bound to `(orgId, userId, toolName, argsHash, exp)`. | `requires sealed confirmation for destructive tools and refuses tampered, expired, or cross-company tokens` |
| **4** | **Stale Authority in Background Work** | Queue consumer (`imports.ts`, `events.ts`), Workflow publish (`workflows.ts`), and Task update (`tasks.ts`) re-query D1 `member` right before acting; removed/demoted users are refused/cancelled. | `refuses background import/task/event delivery when user is removed or demoted mid-run` |
| **5** | **Prompt Injection via Untrusted Data (LLM01)** | DB/CSV/event text is wrapped with `wrapUntrustedData()` / marked untrusted in tool outputs; widgets render text via React JSX auto-escaping (no `dangerouslySetInnerHTML`); tool descriptions and Zod schemas prevent data-driven writes. | `marks injected instructions in order/policy data as untrusted and never triggers a write` |
| **6** | **Over-Broad Tool Permissions / Missing Scopes** | Per-tool scope & role matrix (`requireScope` / `admin` checks) in `src/security.ts`, returning clear `401` / `403` errors. | `enforces per-tool scopes and admin role checks with 403 errors` |
| **7** | **Abuse, Oversized Inputs & Missing Audit Trail** | Tight Zod length/range limits, per-user `UserState` rate limiting on writes/admin calls, `audit_logs` table in Neon (`015_audit_logs.sql`, Forced RLS) recording tool calls without secrets/PII, and secret-hygiene sanitization on errors/logs. | `rejects oversized inputs, records sanitized audit logs, and never leaks secrets in errors` |

## 4. Secret Rotation & Hygiene
- **Never** commit `.dev.vars`, Neon connection strings, or API keys (`.dev.vars.example` contains placeholders only).
- **Rotation:**
  - `BETTER_AUTH_SECRET`: Rotate via `wrangler secret put BETTER_AUTH_SECRET` across Workers sharing `learn-mcp-auth` and clear `jwks` (`DELETE FROM jwks`) so Better Auth mints a fresh keypair.
  - `ELICITATION_HMAC_SECRET`: Rotate via `wrangler secret put ELICITATION_HMAC_SECRET`; any in-flight confirmation tokens expire within 5 minutes and users simply re-confirm.
  - `DATABASE_URL`: Rotate the Neon role password in Neon Console, then update `wrangler secret put DATABASE_URL` (and Hyperdrive if bound).

