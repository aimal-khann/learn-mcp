# Observability — Stockroom Inventory MCP App

## 1. Workers Logs & Tracing (`wrangler.jsonc`)
- `observability.enabled = true`, `invocation_logs = true`, `head_sampling_rate = 1`, and distributed `traces.enabled = true` across default, `staging`, and `production` environments.

## 2. Structured Tool Telemetry (`src/observability.ts`)
Every MCP tool invocation emits a single-line JSON log (`mcp.tool_call`) with:
- `ts`: ISO-8601 timestamp
- `level`: `info` | `warn` | `error`
- `requestId`: UUID per authenticated request
- `orgId`, `userId`, `role`, `tier`: tenant attribution (never logs raw secrets or tokens)
- `tool`: MCP tool name
- `durationMs`: execution time in milliseconds
- `outcome`: `allowed` | `denied` | `confirmation_required` | `error`
- `errorType`: `ForbiddenError` | `QuotaExceeded` | `PostgresError` | `ToolError`

## 3. Persistent Audit Trail (`audit_logs`)
- `recordAuditLog()` writes `(org_id, user_id, tool_name, outcome, metadata)` into the RLS-protected PostgreSQL `audit_logs` table for tenant-visible compliance review.

## 4. Rate-Limit & Quota Telemetry
- `UserState` Durable Object tracks sliding-window write timestamps (20 writes/min/user) and returns `retryAfterSeconds` when throttled.
- `CompanyBilling` Durable Object tracks atomic monthly tool-call counts (`YYYY-MM`) per organization.
