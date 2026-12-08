Live MCP URL: `https://learn-mcp-step-06.aimal-khan.workers.dev/mcp`

# Step 06: Production Data Tools on Neon (Hyperdrive, Writes & Row-Level Security)

## 1. Hyperdrive & Pooled Connections
- **Hyperdrive binding (`HYPERDRIVE`):** Connects the Worker to the `step-06` Neon Postgres branch through Cloudflare's regional connection pooler (`learn-mcp-step-06-db`, ID `c41db604592444a09471e4f9aa729334`).
- **Query caching disabled (`--caching-disabled=true`):** Hyperdrive query caching does not key by `app.tenant_id` session variables. Disabling query caching guarantees one tenant's cached result can never be served to another tenant.

## 2. Two Database Roles (Least Privilege)
- **Owner role (`neondb_owner`):** Used only by `db/migrate.mjs` to run DDL migrations.
- **Connector role (`stockroom_app`):** Created in `db/migrations/005_rls_and_role.sql` with `NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE`. Every `forTenant()` transaction executes `SET LOCAL ROLE stockroom_app` right after `set_config('app.tenant_id', $1, true)`, so runtime tool calls can only `SELECT`, `INSERT`, and `UPDATE` the 5 business tables and cannot alter schemas or `TRUNCATE`.

## 3. Forced Row-Level Security & `forTenant()`
- Every business table (`customers`, `categories`, `products`, `orders`, `order_items`) has `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
- Each table has a fail-closed policy:
  - `USING (org_id = current_setting('app.tenant_id', true))`
  - `WITH CHECK (org_id = current_setting('app.tenant_id', true))`
- When `app.tenant_id` is unset (`NULL`), `org_id = NULL` is falsy, so queries return 0 rows and writes are rejected.
- `forTenant(env, orgId, fn)` opens a single transaction, binds `app.tenant_id` locally (`is_local = true`), switches to `stockroom_app`, runs the tool's queries, and commits (or rolls back on error) so pooled connections never leak tenant state.

## 4. Closing the 7 RLS Gaps (Lesson 19.10)
1. **Company in every key:** All PKs and FKs include `org_id`.
2. **Identical "not found" errors:** `create_order` returns `"Customer not found."` or `"Product not found."` whether a row is missing or belongs to another org.
3. **No `SECURITY DEFINER` functions** exposed to `stockroom_app`.
4. **No views without `security_invoker`** exposed to `stockroom_app`.
5. **No `TRUNCATE`:** `TRUNCATE` is explicitly revoked from `stockroom_app` and `PUBLIC`.
6. **Hyperdrive caching off:** `--caching-disabled=true`.
7. **No row data in logs or errors:** Tool errors return concise validation messages only.

## 5. Data Matrix & Planted Bugs Verification
- `test/production.test.ts` runs a data-matrix check across all 5 tables (`customers`, `categories`, `products`, `orders`, `order_items`) and across `listOrders`, `getSalesSummary`, and `createOrder` for `alphaOrg` vs `betaOrg`.
- **Planted-bug checks caught by the matrix:**
  1. Missing `WHERE org_id = ...` in a query -> caught by Forced RLS (`SET LOCAL ROLE stockroom_app` + `app.tenant_id`).
  2. Policy without `WITH CHECK` -> caught by cross-tenant `INSERT INTO customers` throwing `/row-level security/`.
  3. Query run outside `forTenant()` -> caught by the unset `app.tenant_id` check returning `0` rows on all 5 tables.



## Reflection
- **What I learned:** FORCE ROW LEVEL SECURITY + SET LOCAL ROLE stockroom_app + set_config('app.tenant_id', ..., true) inside orTenant() guarantees fail-closed tenant isolation.
- **What was hard & how I fixed it:** Hyperdrive query caching does not key on session variables; disabled caching (--caching-disabled=true) and added a cross-tenant data matrix test.
- **What I'll learn next:** Supporting hybrid shared and dedicated enterprise databases across companies.
