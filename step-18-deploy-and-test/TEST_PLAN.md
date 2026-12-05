# Cross-Client Manual Test Plan — Step 18

Target MCP URL: `https://learn-mcp-step-18.aimal-khan.workers.dev/mcp`

| # | Area | Prompt / Action | Expected Tool / Behavior | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Auth & Tenancy | Connect & sign in; ask *"Which company am I connected to?"* | OAuth flow completes; `list_my_companies` returns active `orgId` | [x] | [ ] | [x] |
| 2 | Orders Widget | *"Show me our recent orders"* | `list_orders` + interactive `OrdersTable` widget | [x] | [ ] | [x] |
| 3 | Sales Chart | *"Give me a monthly sales summary"* | `get_sales_summary` + interactive `SalesChart` widget | [x] | [ ] | [x] |
| 4 | Order Creation + Events | *"Create a paid order for CUST-01 with 2 units of PROD-01"* | `create_order` + `OrderForm` widget + `order.created` event | [x] | [ ] | [x] |
| 5 | Policy RAG | *"Can I give a 15% discount to a new customer?"* | `search_sales_policy` cites `discount-policy` line 2 with `<untrusted_data>` | [x] | [ ] | [x] |
| 6 | Security Elicitation | Call `clear_draft` without token, then tampered token, then valid `"CLEAR"` | `input_required` → tampered refused → confirmed | [x] | [ ] | [x] |
| 7 | Tasks / Workflow | *"Start a 2025 sales report task"* | `generate_sales_report` + `TaskStatus` widget | [x] | [ ] | [x] |

