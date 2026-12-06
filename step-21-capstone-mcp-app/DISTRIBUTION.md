# Distribution & Monetization — Stockroom Inventory MCP App

## 1. Connector-Native Distribution
Stockroom Inventory ships directly inside **Claude** and **ChatGPT** as a remote Streamable HTTP MCP server (`https://learn-mcp-step-21.aimal-khan.workers.dev/mcp`) with OAuth 2.1 + PKCE and 5 interactive MCP App widgets (`ui://stockroom/*.html`).

## 2. Plans & Usage Limits
| Plan | Monthly Price | Monthly Tool Calls | Target Customer |
| --- | --- | --- | --- |
| **Free** | \$0 | 30 calls/month | Trial warehouses & solo operators |
| **Pro** | \$29 / month | 1,000 calls/month | Active stockrooms & growing retail teams |
| **Ultra** | \$99 / month | 5,000 calls/month | High-volume multi-buyer operations |

## 3. Metering & Self-Serve Checkout Architecture
- **Metering (`CompanyBilling` DO + `src/billing.ts`)**: Every MCP tool call (except `get_my_plan`, `upgrade_plan`, and `list_my_companies`) is metered atomically per organization in `CompanyBilling` (`org:<orgId>:billing`) and synced with PostgreSQL `company_billing`.
- **Upgrade Elicitation**: When an admin calls `upgrade_plan` (`planId: "pro" | "ultra"`) or hits the monthly quota, the server returns an `input_required` URL elicitation pointing to Stripe Test-Mode Checkout (or `/test-checkout` simulator when Stripe API is unavailable).
- **Signed Fulfillment**: `/webhooks/stripe` verifies `stripe-signature` (`STRIPE_WEBHOOK_SECRET`), records `checkout.session.completed`, upgrades the company tier in Postgres and `CompanyBilling` DO immediately, and reflects the new quota in `get_my_plan`.
