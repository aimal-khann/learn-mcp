Live MCP URL: `https://learn-mcp-step-09.aimal-khan.workers.dev/mcp`

# Step 09: Generative UI with MCP Apps

## 1. Self-Contained `ui://` Resources
Built with React 19 + `@modelcontextprotocol/ext-apps/react` (`useApp`, `useHostStyles`) and bundled via `esbuild` (`widgets/build.mjs`) into self-contained HTML documents served with MIME type `text/html;profile=mcp-app`:
- `ui://stockroom/orders-table.html` (`OrdersTable`): interactive search, status filter tabs (`All`, `Paid`, `Pending`), and live **Load Next Page** button calling `list_orders` via `app.callServerTool()`.
- `ui://stockroom/sales-chart.html` (`SalesChart`): KPI summary cards, horizontal bar chart, and interactive dimension switcher (`By Product`, `By Customer`, `By Month`) calling `get_sales_summary`.
- `ui://stockroom/order-form.html` (`OrderForm`): pre-loaded customer/product dropdowns, multi-line item builder, live total calculation, and direct `create_order` submission through the MCP host.

## 2. Portability & Security
- Uses standard `@modelcontextprotocol/ext-apps` APIs only (no client-specific `window.openai` calls), so the same bundles render in both Claude and ChatGPT.
- Every tool returns both `content` (text fallback for models/clients without UI rendering) and `structuredContent` (for the widget).
- Every tool callback from a widget goes through the Worker's OAuth + D1 membership + Forced RLS `forTenant()` guard.

