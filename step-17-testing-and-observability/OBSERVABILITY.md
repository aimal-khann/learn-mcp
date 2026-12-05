# Observability Guide — Stockroom MCP Server (Step 17)

## 1. Workers Logs & Traces Configuration
Enabled in `wrangler.jsonc`:
- `observability.enabled: true`
- `observability.logs.enabled: true`, `head_sampling_rate: 1`, `invocation_logs: true`
- `observability.traces.enabled: true`, `head_sampling_rate: 1`

## 2. Structured Log Schema (`src/observability.ts`)
Every tool invocation emits a single-line JSON log (`event: "mcp.tool_call"`):
- `ts`, `level` (`info` | `warn` | `error`)
- `requestId`, `orgId`, `userId`, `role`, `tier`
- `tool`, `durationMs`, `outcome` (`allowed` | `denied` | `confirmation_required` | `error`)
- `errorType` (when failed; **never** logs secrets, tokens, or full PII)

Sub-operations (Neon transactions, Queue publishes, Workflow triggers) emit `event: "mcp.span"` via `measureSpan()`.

## 3. Where to Look When Something Breaks
1. **Live tail during debugging:**
   ```powershell
   npx wrangler tail learn-mcp-step-17 --format pretty
   ```
2. **Cloudflare Dashboard → Workers & Pages → `learn-mcp-step-17`:**
   - **Logs:** Filter by `event = "mcp.tool_call"` and `outcome = "error"` or `outcome = "denied"`, or trace one call by `requestId`.
   - **Traces:** Inspect request waterfalls across D1 (`AUTH_DB`), Neon (`DATABASE_URL`), `UserState` Durable Objects, `IMPORTS_QUEUE`/`EVENTS_QUEUE`, and `SALES_REPORT_WORKFLOW`.
   - **Metrics:** Monitor request volume, 4xx/5xx error rates, CPU time, and Queue/Workflow lag.
3. **Database Audit Trail:**
   - Query `audit_logs` in Neon (scoped by `org_id` via Forced RLS) for historical tool outcomes.

