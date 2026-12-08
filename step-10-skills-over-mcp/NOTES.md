Live MCP URL: `https://learn-mcp-step-10.aimal-khan.workers.dev/mcp`

# Step 10: Skills over MCP

## 1. Skills Exposed
- **`monthly-sales-review`** (`skill://stockroom/monthly-sales-review/SKILL.md`, shared): Guides the model through calling `get_sales_summary` (monthly + product), `list_orders`, checking `company-playbook` targets, and delivering a structured review with recommendations.
- **`company-playbook`** (`skill://stockroom/company-playbook/SKILL.md`, per-company, `cacheScope: "private"`): Dynamically generated from Neon Postgres `company_playbooks` (with Forced RLS) for the signed-in caller's `orgId`.

## 2. Protocol & Security
- **Endpoints:** Served via `skills/list`, `skills/get`, and standard `resources/list` / `resources/read` with `Cache-Control: private, no-store`.
- **Version bumps on update:** Updating settings via the admin-only `update_company_playbook` tool increments `version` (`1.0.1` → `1.0.2`), prompting MCP clients to re-approve the updated skill.
- **Data-only quoting:** Admin-supplied `focusProductTerms` and `signoffSteps` are length-capped, stripped of control/markdown characters, and rendered inside a fenced JSON `Quoted Company Data (Data Only)` block so user-entered text cannot act as instructions.


## Reflection
- **What I learned:** Skills over MCP give clients repeatable workflows while separating shared playbooks from private, per-company playbooks (Cache-Control: private, no-store).
- **What was hard & how I fixed it:** Preventing prompt injection when admins customize playbook fields; added sanitizeDataField() and a fenced JSON data-only block.
- **What I'll learn next:** Persisting multi-turn user drafts and rate limits with Cloudflare Durable Objects.
