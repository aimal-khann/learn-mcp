Live MCP URL: `https://learn-mcp-step-12.aimal-khan.workers.dev/mcp`

# Step 12: Background Work with Queues

## 1. Queue Architecture (`order-imports` + `order-imports-dlq`)
- **Producer (`bulk_import_orders`):** Validates CSV header (`customer_id,order_date,status,product_id,quantity`) and size limits (`<= 50 KB`, `<= 200` rows), inserts an `imports` row in Neon, enqueues batches of 50 rows wrapped in `TenantEnvelope` (`{ orgId, userId, requestId }`), and returns `importId` immediately.
- **Consumer (`queue()` in `src/index.ts` → `processImportMessage()`):**
  - Re-checks live D1 `member` table before writing; if the user was removed mid-import, marks the import `'refused'` and acknowledges without retrying.
  - Inserts valid rows idempotently using `import_key = "${importId}:${rowNumber}"` (`UNIQUE (org_id, import_key)`), so at-least-once delivery retries never create duplicate orders.
  - Records bad rows (bad date/status/quantity, missing customer/product) in `import_row_errors` and acknowledges (`ack`), while transient database errors trigger `retry()` up to 3 times before moving to `order-imports-dlq`.
- **Status (`get_import_status`):** Scoped to `org_id` and `created_by_user_id`, returning `rowsDone`, `rowsFailed`, `finished`, and up to 10 `sampleErrors`.

## 2. Looking Ahead: File Uploads Extension
Currently CSV text travels inside the tool argument (`<= 50 KB`). Once MCP clients support the experimental File Uploads extension (`ext-file-uploads`), `bulk_import_orders` can return a pre-signed Cloudflare R2 upload URL under `org:<orgId>:imports/<importId>.csv` so large files bypass the model's context window completely.


## Reflection
- **What I learned:** Wrapping queued chunks in a TenantEnvelope, using ON CONFLICT DO NOTHING on import_key, and configuring a DLQ makes bulk imports idempotent and resilient.
- **What was hard & how I fixed it:** Handling users removed from an organization mid-import; re-queried D1 member inside processImportMessage() and marked revoked batches 'refused'.
- **What I'll learn next:** Orchestrating multi-step durable reports with manager approvals using Cloudflare Workflows.
