https://learn-mcp-step-19.aimal-khan.workers.dev/mcp

# Step 19: Generative UI: An Intent-Driven Sales Dashboard

## Composable Widget Library (`widgets/`)
- `kpi-dashboard.tsx` (`ui://stockroom/kpi-dashboard.html`, linked to `get_sales_kpis`): Executive KPI cards (Total Revenue, Paid Orders, AOV, Top Product, Top Customer, Threshold Status) with interactive drill-down buttons (`View Orders`, `Monthly Chart`, `New Order`).
- `orders-table.tsx` (`ui://stockroom/orders-table.html`, linked to `list_orders`): Filterable, cursor-paginated orders table.
- `sales-chart.tsx` (`ui://stockroom/sales-chart.html`, linked to `get_sales_summary`): Interactive bar chart with `By Product`, `By Customer`, and `By Month` tabs.
- `order-form.tsx` (`ui://stockroom/order-form.html`, linked to `open_order_form` / `create_order`): Interactive order entry form.
- `task-status.tsx` (`ui://stockroom/task-status.html`, linked to `generate_sales_report`, `get_task_status`, `confirm_task`, `cancel_task`): Live progress & report task viewer.

## Dashboard Intent Evals (`npm run evals:dashboard`)
- 20-prompt intent-to-widget mapping suite in `evals/dashboard-prompts.json` (`20/20` verified in `evals/DASHBOARD_RESULTS.md`).

## Retrospective: Generative UI vs. Fixed UI
- **Where Generative UI Excels:** Exploratory manager questions (*"how are we doing?"*, *"compare product revenue"*, *"show pending orders for Karachi Foods"*) skip menu navigation and immediately surface the exact widget + live Neon data.
- **Where Fixed UI Is Better:** High-frequency, repetitive data entry (e.g., entering 20 orders in a row) or strict compliance/audit forms where layout predictability and keyboard shortcuts matter more than conversational routing.


## Reflection
- **What I learned:** Sharing a unified design system (widgets/theme.ts) and wiring pp.callServerTool drill-downs lets users jump smoothly from KPIs to tables, charts, and forms.
- **What was hard & how I fixed it:** Ensuring every widget still works with a clean text/JSON fallback when a host doesn't render ui:// HTML frames.
- **What I'll learn next:** Monetizing the connector with Stripe subscriptions and Durable Object usage metering.
