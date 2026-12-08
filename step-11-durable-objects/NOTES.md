Live MCP URL: `https://learn-mcp-step-11.aimal-khan.workers.dev/mcp`

# Step 11: Per-User State with Durable Objects

## 1. `UserState` Durable Object (`src/user-state.ts`)
- Bound in `wrangler.jsonc` as `USER_STATE` (`new_sqlite_classes: ["UserState"]`).
- Every user's object is named via `tenantObjectName(tenant, "user:" + tenant.userId)` → `org:<orgId>:user:<userId>`, derived strictly from the verified token and never from tool input.
- Two users with the same `userId` in different companies always route to distinct Durable Object instances.

## 2. Draft Order Flow & 24-Hour Alarm
- **`add_to_draft`**: Merges customer/date/status and line items into strongly consistent Durable Object storage and schedules an alarm 24 hours ahead.
- **`view_draft`**: Reads the current draft without mutating state.
- **`clear_draft`**: Deletes the draft.
- **`submit_draft`**: Validates the draft, saves the order in Neon Postgres via `createOrder()`, and clears the draft only after Neon commits.
- **`alarm()`**: Automatically deletes drafts left untouched for 24 hours.

## 3. Per-User Write Rate Limit
- Every write tool checks `UserState.checkWriteRateLimit()` (sliding window of **20 write calls per minute** per user).
- Exceeding the limit returns a clear recoverable error with `retryAfterSeconds` so the model knows when to retry.


## Reflection
- **What I learned:** Keying UserState Durable Objects as org:<orgId>:user:<userId> gives fast per-user draft persistence, 24h alarm cleanup, and sliding-window write rate limiting.
- **What was hard & how I fixed it:** Avoiding lost drafts if Neon fails during submit_draft; cleared the Durable Object draft only after createOrder() commits.
- **What I'll learn next:** Offloading bulk CSV imports to background Cloudflare Queues.
