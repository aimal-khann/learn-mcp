# Tenancy Architecture & Decision Record

## 1. Isolation Model Comparison

| Criterion | Shared Schema + Forced RLS (Pool) | Schema per Tenant (Bridge) | Database / Neon Branch per Tenant (Silo) |
|---|---|---|---|
| **Isolation** | Row-level (`org_id` + `FORCE ROW LEVEL SECURITY`) | Namespace-level (`search_path` per tenant) | Physical database / branch boundary |
| **Cost** | Lowest (one DB & Hyperdrive config for all shared tenants) | Medium (catalog bloat at high tenant counts) | Highest (dedicated Hyperdrive config & Neon DB per tenant) |
| **Migrations** | Run once on shared DB | Must loop over every tenant schema | Run once per database via `db/migrate.mjs` |
| **Noisy Neighbours** | Shared compute/IOPS; mitigated via limits & pagination | Shared compute/IOPS | Isolated compute/branch per enterprise tenant |
| **Backups & Compliance** | Shared PITR; logical export per `org_id` | Per-schema `pg_dump` | Independent Neon branch/PITR & data residency |

## 2. Decision
We adopt a **hybrid two-tier model** behind one `forTenant(env, ctx, fn)` router:
- **`shared` tier (default):** All standard distributors share one Neon database (`HYPERDRIVE`) with composite `(org_id, ...)` keys, least-privilege role `stockroom_app`, and `FORCE ROW LEVEL SECURITY` (`app.tenant_id` set per transaction).
- **`enterprise` tier:** Large retailers requiring dedicated isolation route through `HYPERDRIVE_ENTERPRISE` to their own Neon database (`step-07-enterprise`), running the exact same numbered migrations.

No MCP tool knows which tier it is talking to — `resolveTenantDatabase()` handles routing from `TenantContext.tier`.

## 3. Tenant Context Touchpoints
1. **Auth & Membership (`src/tenant.ts`):** Every `/mcp` request verifies the Bearer token and queries D1 `member` + `organization` live, resolving `{ userId, orgId, orgName, role, tier, requestId }`. No tool accepts `org_id` or `user_id` as input.
2. **Postgres (`src/sales.ts`):** `forTenant()` routes to `HYPERDRIVE` or `HYPERDRIVE_ENTERPRISE`, sets `set_config('app.tenant_id', orgId, true)`, and drops to `SET LOCAL ROLE stockroom_app`.
3. **Workers KV (`SETTINGS_KV`):** Per-company settings are cached under `tenantKey(ctx, "settings")` (`org:<orgId>:settings`).
4. **Future Primitives:** `tenantObjectName(ctx, kind)` (`org:<orgId>:<kind>`) and `TenantEnvelope` (`{ orgId, userId, requestId }`) carry tenant identity into Durable Objects, Queues, Workflows, Tasks, and Events.

## 4. Cross-Tenant Verification (`tests/tenancy/isolation.test.ts`)
Verified with `npm test`:
- Tenant helper formatting (`tenantKey`, `tenantObjectName`, `createTenantEnvelope`)
- Shared vs. enterprise Hyperdrive routing (`HYPERDRIVE` vs. `HYPERDRIVE_ENTERPRISE`)
- Non-admin (`member`) blocked from `update_company_settings` (`403 Forbidden`)
- Admin `remove_member` immediately revokes access on the removed user's next `/mcp` call (`403`)
- Cross-tenant isolation between Shared Org (`org_shared_a`) and Enterprise Org (`org_ent_b`) across `list_orders`, `create_order`, `company_settings`, and `SETTINGS_KV` keys

