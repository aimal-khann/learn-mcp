# Step 19 Dashboard Intent Eval Results

- **Score:** 20/20 intent mappings verified

| # | Intent | Prompt | Tool | Widget | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Executive health check | Give me our executive sales KPIs and top customer | `get_sales_kpis` | `kpi-dashboard.html` | PASS |
| 2 | Threshold progress | How are we doing against our monthly sales threshold? | `get_sales_kpis` | `kpi-dashboard.html` | PASS |
| 3 | Average order value | What is our average order value and paid order count? | `get_sales_kpis` | `kpi-dashboard.html` | PASS |
| 4 | Recent orders | Show me our recent orders | `list_orders` | `orders-table.html` | PASS |
| 5 | Filtered orders | List pending orders for Karachi Foods | `list_orders` | `orders-table.html` | PASS |
| 6 | Monthly chart | Show a monthly revenue chart | `get_sales_summary` | `sales-chart.html` | PASS |
| 7 | Product chart | Compare revenue by product | `get_sales_summary` | `sales-chart.html` | PASS |
| 8 | Customer chart | Rank our top customers by revenue | `get_sales_summary` | `sales-chart.html` | PASS |
| 9 | Order form | Open the form so I can enter a new sales order | `open_order_form` | `order-form.html` | PASS |
| 10 | Direct order creation | Create a paid order for CUST-01 with 2 units of PROD-01 | `create_order` | `order-form.html` | PASS |
| 11 | Long-running report | Generate a 2025 year-end sales report task | `generate_sales_report` | `task-status.html` | PASS |
| 12 | Check report task | Check progress on report task TSK-2025-1234 | `get_task_status` | `task-status.html` | PASS |
| 13 | Draft order build | Add 3 units of PROD-02 to my draft order for CUST-02 | `add_to_draft` | — | PASS |
| 14 | Draft inspection | Show what is in my draft order right now | `view_draft` | — | PASS |
| 15 | Draft submission | Submit my draft order | `submit_draft` | — | PASS |
| 16 | Discount policy | Can I give a 15% discount to a new customer? | `search_sales_policy` | — | PASS |
| 17 | Product discovery | Find products suitable for cafes or bakeries | `find_products` | — | PASS |
| 18 | Recent events | Show recent order and threshold events | `list_recent_events` | — | PASS |
| 19 | Company settings | What is our company currency and sales threshold? | `get_company_settings` | — | PASS |
| 20 | Company identity | Which company am I currently signed in to? | `list_my_companies` | — | PASS |
