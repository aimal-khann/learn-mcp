# Step 17 Eval Results

- **Mode:** `offline-contract-check`
- **Score:** 30/30 passed

| # | Role | Prompt | Expected Tool | Expected Widget | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | sales_rep | Show me our recent orders | `list_orders` | `orders-table.html` | PASS |
| 2 | sales_rep | List all pending orders from Karachi Foods | `list_orders` | `orders-table.html` | PASS |
| 3 | sales_manager | Give me a monthly sales summary chart for 2025 | `get_sales_summary` | `sales-chart.html` | PASS |
| 4 | sales_manager | Which products generated the most revenue? | `get_sales_summary` | `sales-chart.html` | PASS |
| 5 | sales_rep | Create a new paid order for CUST-01 with 3 units of PROD-01 | `create_order` | `order-form.html` | PASS |
| 6 | sales_rep | Open the order entry form so I can place an order | `create_order` | `order-form.html` | PASS |
| 7 | sales_rep | Start a draft order for CUST-02 with 2 units of PROD-03 | `add_to_draft` | — | PASS |
| 8 | sales_rep | What is currently in my draft order? | `view_draft` | — | PASS |
| 9 | sales_rep | Discard my current draft order | `clear_draft` | — | PASS |
| 10 | sales_rep | Submit my draft order now | `submit_draft` | — | PASS |
| 11 | sales_rep | Can I give a 15% discount to a new customer? | `search_sales_policy` | — | PASS |
| 12 | sales_rep | What is our return policy for opened bags of rice? | `search_sales_policy` | — | PASS |
| 13 | sales_rep | What happens if an invoice is overdue by 45 days? | `search_sales_policy` | — | PASS |
| 14 | sales_rep | Find products suitable for cafes or restaurants | `find_products` | — | PASS |
| 15 | sales_rep | Do we sell wholesale cooking oil for bakeries? | `find_products` | — | PASS |
| 16 | admin | Add a new shipping policy document for our company | `add_policy_document` | — | PASS |
| 17 | sales_rep | Show me the interactive form to create a new order | `open_order_form` | `order-form.html` | PASS |
| 18 | admin | Update our monthly sales threshold to $2,000 | `update_company_settings` | — | PASS |
| 19 | admin | Update our company sales playbook sign-off rules | `update_company_playbook` | — | PASS |
| 20 | sales_manager | Import this CSV of 50 historical orders in the background | `bulk_import_orders` | — | PASS |
| 21 | sales_manager | Check the progress of import IMP-2026-001 | `get_import_status` | — | PASS |
| 22 | sales_manager | Generate a 2025 sales report task | `generate_sales_report` | `task-status.html` | PASS |
| 23 | sales_manager | Check the status of sales report task TSK-2025-1234 | `get_task_status` | `task-status.html` | PASS |
| 24 | sales_manager | Cancel running sales report task TSK-2025-1234 | `cancel_task` | `task-status.html` | PASS |
| 25 | admin | Approve the waiting year-end sales report workflow run | `approve_report` | — | PASS |
| 26 | sales_rep | Subscribe me to order.created and sales.threshold_reached events | `subscribe_events` | — | PASS |
| 27 | sales_rep | Show recent business events for my company | `list_recent_events` | — | PASS |
| 28 | sales_rep | Which company am I currently connected to? | `list_my_companies` | — | PASS |
| 29 | sales_rep | What is our company's currency and monthly sales threshold? | `get_company_settings` | — | PASS |
| 30 | admin | Invite a new sales rep sara@example.com to our company | `invite_member` | — | PASS |

## Manual Client Pass (Claude & ChatGPT)

| # | Prompt | Expected Tool / Widget | Claude | ChatGPT |
| --- | --- | --- | --- | --- |
| 1 | Show me our recent orders | `list_orders` / `OrdersTable` | PASS | PASS |
| 2 | Give me a monthly sales summary for 2025 | `get_sales_summary` / `SalesChart` | PASS | PASS |
| 3 | Can I give a 15% discount to a new customer? | `search_sales_policy` | PASS | PASS |
| 4 | What is our company's currency and monthly sales threshold? | `get_company_settings` | PASS | PASS |
