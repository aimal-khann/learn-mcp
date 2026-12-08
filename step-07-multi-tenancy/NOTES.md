Live MCP URL: `https://learn-mcp-step-07.aimal-khan.workers.dev/mcp`

# Step 07: Multi-Tenant MCP Servers and Databases

- **Decision Record:** See [TENANCY.md](./TENANCY.md) for the full isolation model comparison (`shared` vs. `enterprise`), touchpoints, and cross-tenant test summary.
- **Tenant Context (`src/tenant.ts`):** Resolves `{ userId, orgId, orgName, role, tier, requestId }` per request from the verified token + live D1 `member` check, and exports `tenantKey()`, `tenantObjectName()`, and `TenantEnvelope`.
- **Tenant Router (`src/sales.ts`):** Routes `shared` tenants to `HYPERDRIVE` (`step-07` Neon branch) and `enterprise` tenants to `HYPERDRIVE_ENTERPRISE` (`step-07-enterprise` Neon branch), running the same `001`–`007` migrations via `npm run db:migrate`.
- **Company & Admin Tools (`src/index.ts`):** `list_my_companies`, `get_company_settings`, admin-only `update_company_settings` (KV-cached under `org:<orgId>:settings`), `invite_member`, and `remove_member`.


## Reflection
- **What I learned:** Resolving { orgId, role, tier } from D1 on every request and routing shared vs enterprise via esolveTenantDatabase() keeps multi-tenant boundaries clean.
- **What was hard & how I fixed it:** Making sure KV cache keys (org:<orgId>:settings) invalidate on update and revoked members immediately hit 403 on their next /mcp call.
- **What I'll learn next:** Adding semantic search over company policies and products using pgvector and Workers AI.
