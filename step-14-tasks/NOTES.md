https://learn-mcp-step-14.aimal-khan.workers.dev/mcp

# Step 14: Long-Running Work with Tasks

## Client Support Notes (`io.modelcontextprotocol/tasks`)
- **MCP Tasks Extension (`io.modelcontextprotocol/tasks`):** Supported natively via JSON-RPC `tasks/get`, `tasks/cancel`, `tasks/update`, `tasks/list`, and `tasks/result` on `/mcp`, backed by the Step 13 `GenerateSalesReportWorkflow` Cloudflare Workflow.
- **Claude / ChatGPT Fallback:** Because Tasks (`io.modelcontextprotocol/tasks`) is a Beta extension whose host support varies across plans and web clients, `generate_sales_report`, `get_task_status`, `confirm_task`, `cancel_task`, plus Step 13's `start_sales_report`, `get_report_status`, and `approve_report` are all exposed as standard MCP tools so both Claude and ChatGPT work reliably today.

## Architecture
- **Task Handle -> Workflow Instance:** Each `taskId` (`TSK-<year>-<id>`) maps 1:1 to a `GenerateSalesReportWorkflow` instance ID and a tenant-scoped `reports` row in Neon (Protected by Forced RLS).
- **Progress & Cancellation:** Workflow steps update `progress` (`5` -> `100`) and `current_step` in Neon. `tasks/cancel` (and `cancel_task`) calls `instance.terminate()` on the Cloudflare Workflow and marks the task `cancelled`.
- **`input_required` & Run-Time Authority:** When `endDate - startDate > 366` days, the Workflow pauses in `task_status = 'input_required'` and waits on `step.waitForEvent("task-confirmation")`. On `tasks/update` (`confirm_task`), `verifyTaskUpdateAuthority` verifies the caller is the same `orgId` and `userId` and re-checks D1 `member` to confirm the user is still an active member of the company; if removed while waiting, the task is cancelled with a clear reason.
- **UI Widget (`TaskStatus`):** `ui://stockroom/task-status.html` renders the live progress bar, status pill, `Refresh Status` / `Cancel Task` / `Confirm & Run` actions, and completed sales summary tables.


## Reflection
- **What I learned:** Supporting 	asks/get, 	asks/cancel, 	asks/update, and 	asks/result alongside standard fallback tools keeps long-running tasks usable across all MCP clients.
- **What was hard & how I fixed it:** Pausing multi-year ranges (>366 days) with input_required and re-verifying D1 membership inside erifyTaskUpdateAuthority() before resuming.
- **What I'll learn next:** Publishing deduplicated domain events (order.created, sales.threshold_reached) via Queues.
