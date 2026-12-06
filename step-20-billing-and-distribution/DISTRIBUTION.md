# Distribution & Directory Submission Pack — Stockroom MCP

## 1. Target Directories
- **Claude Connectors Directory** (`claude.ai` / Claude Desktop)
- **ChatGPT Plugin Directory** (`chatgpt.com`)
- **Production MCP Endpoint:** `https://learn-mcp-step-20.aimal-khan.workers.dev/mcp`

## 2. Directory Review Checklist
- [x] **OAuth 2.1 Discovery & Auth:** `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, Dynamic Client Registration, and Better Auth login/consent pages.
- [x] **Multi-Tenant Isolation:** Every request resolves `orgId` from the verified token and enforces Forced Row-Level Security in Neon Postgres + tenant-named Durable Objects (`org:<orgId>`).
- [x] **Least-Privilege Annotations:** Every tool sets `readOnlyHint` / `destructiveHint` / `idempotentHint`.
- [x] **Destructive & Cost Confirmations:** Form-mode elicitation (`input_required` + HMAC-sealed `requestState`) for destructive actions and costly jobs; URL-mode elicitation for Stripe Checkout (no card forms inside chat or widgets).
- [x] **Interactive Widgets (`ui://`):** Portable React MCP Apps (`@modelcontextprotocol/ext-apps`) with text fallbacks.
- [x] **Observability & Security:** Structured JSON logs, `SECURITY.md`, `OBSERVABILITY.md`, and `audit_logs`.
- [ ] **Custom Branded Domain & Logo:** Optional custom domain (`mcp.stockroom.example`) + 512×512 PNG icon before public submission.

## 3. Privacy Policy (Draft)
Stockroom MCP processes authenticated user identifiers (`userId`, `email`, `orgId`) solely to enforce company-scoped access to sales orders, policies, and reports. Business records reside in isolated Neon Postgres rows protected by Forced Row-Level Security. Billing payments are processed externally by Stripe; Stockroom never stores raw payment card details.

## 4. Terms of Service (Draft)
Access is governed by the company's active subscription plan (`Free`: 50 calls/mo, `Pro`: $29/mo for 1,000 credits/mo, `Ultra`: $99/mo for 5,000 credits/mo). Usage resets monthly. Administrators may upgrade or cancel subscriptions at any time via Stripe Checkout.

## 5. Reviewer Test Account Plan
- **MCP URL:** `https://learn-mcp-step-20.aimal-khan.workers.dev/mcp`
- **Test User:** Dedicated reviewer account created via `/login` (Sign Up tab creates an isolated personal company with `admin` role and seeded sample sales data).
- **Test Card (Stripe Test Mode):** `4242 4242 4242 4242`, any future expiry, any 3-digit CVC.
- **Suggested Reviewer Prompts:**
  1. `"Show my current plan and usage"` (`get_my_plan` + `PlanStatus` widget)
  2. `"Show me our recent orders"` (`list_orders` + `OrdersTable` widget)
  3. `"Give me our executive sales KPIs"` (`get_sales_kpis` + `SalesKpiDashboard` widget)
  4. `"Upgrade my company plan to Pro"` (`upgrade_plan` → URL-mode Stripe Checkout)

