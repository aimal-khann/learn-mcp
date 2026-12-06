# Client Engagement — Stockroom Inventory MCP App

## 1. Discovery Notes
- **Client Profile**: Multi-warehouse wholesale & cafe supply distributor (3–15 staff buyers and warehouse leads per location) currently tracking stock levels and supplier reorders across spreadsheets and email threads.
- **Core Pain Points**:
  1. Buyers discover low-stock SKUs too late during busy shifts.
  2. Creating purchase orders requires switching between supplier PDF terms (MOQs, lead times, damage claims) and an ERP form.
  3. Warehouse staff need a fast, mobile/chat-native way to receive POs and adjust stock without accidental negative counts or cross-branch data leaks.
- **Why an MCP App (Not a Standalone Website)**: Staff already work in Claude and ChatGPT for daily purchasing, vendor emails, and forecasting. Shipping Stockroom Inventory as a connector-native MCP App puts live widgets (`StockTable`, `ReorderForm`, `PoCard`, `InventoryKpi`, `PlanStatus`) directly inside their chat workflow with zero extra login portals.

## 2. Proposal & Scope
- **Core Deliverables**:
  - Multi-tenant OAuth 2.1 + Better Auth (`AUTH_DB`) with company membership & admin/member RBAC.
  - 3NF PostgreSQL inventory schema with Forced Row-Level Security (`suppliers`, `inventory_products`, `stock_movements`, `purchase_orders`, `po_items`).
  - 4 domain MCP App widgets + 1 billing widget chosen automatically from user intent.
- **3 Value-Add Extras**:
  1. `pgvector` + Workers AI semantic search over supplier terms & inventory catalog.
  2. `UserState` Durable Object for multi-turn PO drafts & write rate limiting.
  3. Self-serve Stripe Test-Mode Billing (`Free` / `Pro $29` / `Ultra $99`).

## 3. Pricing Agreement
- **Free**: \$0/month — 30 tool calls/month (pilot & evaluation).
- **Pro**: \$29/month — 1,000 tool calls/month (single warehouse team).
- **Ultra**: \$99/month — 5,000 tool calls/month (high-volume purchasing teams).

## 4. Demo Feedback Incorporated
- Added a **Low-Stock Only** filter toggle directly inside the `StockTable` widget and a one-click **Receive PO** button inside `PoCard` (gated to `admin`/`owner` roles).
- Added **Abstention** on `search_supplier_terms` when similarity is below threshold so buyers are never shown hallucinated vendor policies.
- Added **Pro (\$29, 1k)** and **Ultra (\$99, 5k)** options to `upgrade_plan` and `PlanStatus`.

## 5. Acceptance Tests
| # | Acceptance Criterion | Verification Method | Status |
| --- | --- | --- | --- |
| AT-1 | Low-stock SKUs render in `StockTable` and KPIs in `InventoryKpi` | `list_inventory` + `get_inventory_kpis` in Claude/ChatGPT & Vitest | Passed |
| AT-2 | Buyers can build multi-turn PO drafts (`UserState` DO) and submit to Postgres `PoCard` | `add_to_po_draft` -> `submit_po_draft` + sealed `clear_po_draft` | Passed |
| AT-3 | Negative stock movements are rejected; `receive_purchase_order` requires `admin` | `tests/inventory.test.ts` (`record_stock_movement`, `403 Forbidden`) | Passed |
| AT-4 | Tenant A cannot view Tenant B's POs or inventory (Forced RLS + `org_id`) | `tests/inventory.test.ts` cross-tenant `get_purchase_order` check | Passed |
| AT-5 | Supplier terms search wraps output in `<untrusted_data>` and abstains on off-topic queries | `tests/inventory.test.ts` `search_supplier_terms` hit + miss | Passed |

