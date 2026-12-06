# Release & Rollback Guide — Stockroom MCP Server (Step 18)

## 1. Environments
- **Local (`dev`):** `npm run dev` (`http://localhost:8787/mcp`), `.dev.vars` secrets.
- **Staging (`env.staging`):** `learn-mcp-step-18-staging` (`https://learn-mcp-step-18-staging.aimal-khan.workers.dev/mcp`), `npm run deploy:staging`.
- **Production (`env.production`):** `learn-mcp-step-18` (`https://learn-mcp-step-18.aimal-khan.workers.dev/mcp`), `npm run deploy:production`.

## 2. Pre-Release Checklist
- [ ] `npm run db:migrate` applied cleanly to target Neon branch
- [ ] `npm run typecheck` passed (`build:widgets && wrangler types && tsc`)
- [ ] `npm run evals` passed (`30/30`)
- [ ] `npm test` passed (`integration.test.ts`, `security.test.ts`, `events.test.ts`)
- [ ] Staging deployed and verified (`/healthz`, OAuth `/mcp` 401 challenge, cross-client spot-check)
- [ ] Secrets verified per environment (`wrangler secret list --env staging` / `--env production`)

## 3. Gradual Rollout & Rollback
- List deployed versions:
  ```powershell
  npx wrangler versions list --env production
  ```
- Gradual traffic split (e.g., 10% canary → 100%):
  ```powershell
  npx wrangler versions deploy <version-id>@10 <previous-version-id>@90 --env production
  ```
- Instant rollback to previous version:
  ```powershell
  npx wrangler rollback --env production -y
  ```

## 4. Post-Release Monitoring
- Tail live structured logs (`mcp.tool_call`, `mcp.span`):
  ```powershell
  npx wrangler tail learn-mcp-step-18 --format pretty
  ```
- Watch error rate (`outcome: "error"`), 401/403 spikes, and latency in Cloudflare Dashboard → Workers → `learn-mcp-step-18` → **Logs / Traces / Metrics**.

