https://learn-mcp-step-15.aimal-khan.workers.dev/mcp

# Step 15: Events

## Client Support Notes (`io.modelcontextprotocol/events`)
- **MCP Events Extension (`io.modelcontextprotocol/events`):** Beta extension supporting poll (`events/poll`, `events/list`), subscription (`events/subscribe`, `events/unsubscribe`), and optional webhook delivery.
- **Client Support Matrix (as of Nov 2026):** Claude does not yet support the Events extension natively, and ChatGPT supports webhook-only delivery. Therefore, `subscribe_events` and `list_recent_events` are exposed as standard MCP tools so both Claude and ChatGPT can subscribe, trigger, and inspect events reliably.

## Architecture
- **Events:**
  - `order.created`: `{ orderId, total, customerName }` (no email or personal data).
  - `sales.threshold_reached`: `{ month, total, threshold }` (emitted once per month/threshold via `UserState.shouldEmitThreshold`).
- **Async Queue (`order-events`):** `create_order` and `submit_draft` publish `EventQueueMessage` (with the Step 7 `TenantEnvelope`) to `EVENTS_QUEUE` so slow subscribers/webhooks never block tool calls.
- **Deduplication & Tenant Isolation:**
  - `domain_events` enforces `(org_id, event_id)` primary key + Forced RLS, so duplicate queue deliveries are ignored.
  - `UserState` Durable Object maintains per-user subscriptions, `seenEventIds` deduplication, and `lastThresholdSent`.
- **Tasks & Widgets Integration:** `sales.threshold_reached` includes a `suggestedAction` guiding the model to start `generate_sales_report` (opening the `TaskStatus` widget) or show the Sales Chart widget.

## Project Defence Video
- Pending recording (tracked in `remaining-tasks.html`).


## Reflection
- **What I learned:** Emitting domain events after transaction commit and deduplicating at both Neon (domain_events) and UserState DO prevents duplicate alerts on queue retries.
- **What was hard & how I fixed it:** Avoiding repeated monthly threshold alerts on every subsequent order; tracked shouldEmitThreshold per month in UserState.
- **What I'll learn next:** Hardening every endpoint with a formal threat model, sealed confirmations, and audit logs.
