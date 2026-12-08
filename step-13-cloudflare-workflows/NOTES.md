https://learn-mcp-step-13.aimal-khan.workers.dev/mcp

# Step 13: Durable Jobs with Cloudflare Workflows

## Architecture
- **Workflow (`GenerateSalesReportWorkflow` in `src/workflows.ts`):**
  Bound in `wrangler.jsonc` as `SALES_REPORT_WORKFLOW` (`generate-sales-report`).
  1. `init-report`: Inserts or resumes the `reports` row in Neon (idempotent via `ON CONFLICT (org_id, report_id) DO UPDATE`).
  2. `fetch-orders-page-<n>`: Reads a year of orders from Neon in deterministic 50-row pages (`ORDER BY o.order_id ASC, oi.line_number ASC LIMIT 50 OFFSET ...`) through the `forTenant` tenant router + Forced RLS.
  3. `compute-report-summaries`: Pure deterministic aggregation by month, product, and customer.
  4. `save-draft-report`: Saves `summary_json` and transitions the report to `awaiting_approval` (guarded by `status IN ('running', 'awaiting_approval')`).
  5. `wait-for-manager-approval`: Uses `step.waitForEvent("report-approval", { timeout: "24 hours" })`. While waiting, the Workflow instance hibernates and uses zero CPU.
  6. `verify-authority-and-publish`: Re-checks in D1 (`member` table) that the approver is still an `admin`/`owner` of `envelope.orgId` and the starter is still a member. If either lost access, marks the report `refused` with a clear reason; otherwise sets `status = 'published'` with `COALESCE(published_at, NOW())`.

## MCP Tools
- `start_sales_report` (`year`) — starts a Workflow instance with the Step 7 `TenantEnvelope` and returns `runId`.
- `get_report_status` (`runId`) — returns current step, Workflow state, any error, and the report summary (scoped to `tenant.orgId` via Forced RLS).
- `approve_report` (`runId`) — admin/owner-only tool that sends the `report-approval` event to the Workflow instance.


## Reflection
- **What I learned:** WorkflowEntrypoint steps (step.do, step.waitForEvent) survive Worker restarts while aggregating paged Postgres reads and pausing for manager approval.
- **What was hard & how I fixed it:** Ensuring an approver who gets demoted before publishing cannot publish a report; added checkRunAuthority() right before publishing.
- **What I'll learn next:** Exposing long-running Workflows through the MCP Tasks protocol and a live TaskStatus widget.
