Live MCP URL: `https://learn-mcp-step-21.aimal-khan.workers.dev/mcp`

# Step 21 Capstone Notes — Stockroom Inventory MCP App

## 1. Architecture Overview
```mermaid
flowchart LR
  Host["Claude / ChatGPT Host"] -->|OAuth 2.1 + MCP Streamable HTTP| Worker["Cloudflare Worker (src/index.ts)"]
  Worker -->|Auth & Orgs| D1["D1 AUTH_DB (Better Auth)"]
  Worker -->|Forced RLS + 3NF + pgvector| Neon["Neon Postgres (step-21)"]
  Worker -->|PO Drafts & Rate Limit| UserDO["UserState DO (org:user)"]
  Worker -->|Quota & Plan Tier| BillDO["CompanyBilling DO (org)"]
  Worker -->|Embeddings @cf/baai/bge-m3| AI["Workers AI"]
  Worker -->|Checkout & Signed Webhooks| Stripe["Stripe Test Mode"]
```

## 2. Chosen Extras (3) & Justification
1. **`pgvector` + Workers AI (`src/retrieval.ts`)**: Buyers routinely ask fuzzy questions ("damaged shipment claims", "cafe espresso beans") that exact SKU lookups miss. Semantic search with similarity-threshold abstention and `<untrusted_data>` wrapping solves this safely.
2. **`UserState` Durable Object (`src/user-state.ts`)**: Purchasing happens across multiple chat turns ("start a PO with SUP-03, add tea, add coffee, submit"). Keying a SQLite DO by `org:<orgId>:user:<userId>` persists drafts with a 7-day alarm TTL and enforces 20 writes/min rate limiting.
3. **Self-Serve Stripe Test-Mode Billing (`src/billing.ts`, `src/company-billing.ts`)**: SaaS connectors need instant self-serve monetization (`Free` \$0/30, `Pro` \$29/1k, `Ultra` \$99/5k) with atomic `CompanyBilling` DO metering and HMAC-verified `/webhooks/stripe` fulfillment.

## 3. Omitted Extras (Why Not Included)
- **Omitted Extras & Known Limits (Why Not Included)**
  - **Enterprise Dedicated DB Routing (Step 08)**: All pilot tenants share the Forced-RLS Neon cluster cleanly without extra Hyperdrive bindings. *(Note: Cloudflare account reached the 10-Hyperdrive limit, so `wrangler.jsonc` omits Hyperdrive bindings and `resolveTenantDatabase()` connects via `DATABASE_URL` secret.)*
- **Multi-Step Durable Workflows (Step 15)**: Standard PO creation and receiving complete synchronously inside single ACID Postgres transactions.
- **Background Tasks (Step 16)**: Stock queries and PO submissions finish in milliseconds without needing async polling.
- **Real-Time Event Streams / Queues (Step 17)**: Inventory updates are immediately visible via widget tool refreshes (`callServerTool`).
- **Per-Tenant Skills (Step 18)**: Domain instructions are already embedded cleanly in tool descriptions and supplier terms RAG.

## 4. Evaluation & Test Results
- **25-Prompt Eval Suite (`npm run evals`)**: **25 / 25 passed** (`offline-contract-check` verifying all 16 tools, 5 widget URIs, and RBAC scope mappings — no live LLM API key was used; supplemented by live manual multi-widget passes in Claude and ChatGPT).
- **Vitest Integration & Isolation Suite (`npm test`)**: **8 / 8 tests** covering OAuth PRM/401, wrong-audience JWT rejection, 16-tool registration, cross-tenant RLS isolation, negative-stock guard, admin RBAC (`403`), `pgvector` abstention + `<untrusted_data>`, `UserState` DO drafts + sealed `requestState` confirmation, and Stripe webhook signature verification + Ultra upgrade.

## 5. Setup & Deployment Steps
1. `npm install --legacy-peer-deps`
2. Configure `.dev.vars` (or Wrangler secrets) with `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `DATABASE_URL`, `ELICITATION_HMAC_SECRET`, `STRIPE_SECRET_KEY`, and `STRIPE_WEBHOOK_SECRET`.
3. `npm run db:migrate` (applies `001_inventory_schema.sql` & `002_ensure_company_settings_cols.sql`).
4. `npm run typecheck && npm run evals && npm test`
5. `npm run deploy` -> connects at `https://learn-mcp-step-21.aimal-khan.workers.dev/mcp`.

## 6. 3-Minute Demo Script
1. **0:00–0:45 (Discovery & KPIs)**: Ask *"Show me our stockroom KPIs and low-stock items"* -> renders `InventoryKpi` and `StockTable` widgets.
2. **0:45–1:30 (Semantic Search + Multi-Turn Draft)**: Ask *"What are the supplier rules for damaged shipments?"* (`search_supplier_terms` with `<untrusted_data>`), then *"Start a PO draft with SUP-03 for 15 boxes of SKU-103"* (`UserState` DO).
3. **1:30–2:15 (Submit & Receive PO)**: Ask *"Submit my PO draft"* -> renders `PoCard`, then click **Receive PO** (admin-gated) to increment on-hand stock atomically.
4. **2:15–3:00 (Billing & Isolation)**: Ask *"Check our plan and upgrade options"* -> renders `PlanStatus` (`Free` / `Pro $29` / `Ultra $99`), showing self-serve Stripe Checkout elicitation.

## 7. Pricing & Entrepreneurial Reflection
- **First Service at a Price per Result:** Before scaling self-serve subscriptions, our first paid service for a local wholesale or cafe-chain distributor is a **done-with-you Stockroom Reorder Audit & PO Automation Setup** priced at **\$150 per warehouse onboarding + \$15 per automated supplier PO batch generated and verified** — the client pays only for tangible reorder batches produced, not unused software seats.
- **Self-Serve SaaS Tiers:** Once onboarded, teams continue on usage-based organization tiers (**Free** \$0 / 30 calls, **Pro** \$29 / 1,000 calls, **Ultra** \$99 / 5,000 calls).
- **Reflection:** Shipping Stockroom Inventory as a **connector-native MCP App** eliminates the hardest SaaS distribution hurdle: getting warehouse staff to adopt yet another web dashboard. Instead, the product meets buyers directly inside Claude and ChatGPT, where they already triage vendor emails and spreadsheets, while client-driven acceptance criteria kept v1 focused on stock levels, POs, and supplier terms without over-building unused ERP modules.

## 8. Reflection
- **What I learned:** Building a full-domain MCP App from scratch (3NF inventory schema, 5 intent-driven widgets, Durable Object drafts, `pgvector` RAG, and Stripe billing) showed how cleanly MCP composes inside existing AI chat hosts.
- **What was hard & how I fixed it:** Hitting Cloudflare's 10-Hyperdrive limit and Vitest remote AI binding timeouts broke local runs; I routed via `DATABASE_URL` in `resolveTenantDatabase()` and disabled remote bindings in `vitest.config.ts` with `USE_TEST_EMBEDDER=1`.
- **What I'll learn next:** Running live LLM evaluation suites against staging automatically and gathering real warehouse buyer feedback to iterate on v1.1.

