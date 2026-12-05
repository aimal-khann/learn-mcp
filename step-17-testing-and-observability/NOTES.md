https://learn-mcp-step-17.aimal-khan.workers.dev/mcp

# Step 17: Testing, Evals and Observability

## Summary
- **Tests (`npm test`):** **3 test files, 10/10 tests passed** in Cloudflare Workers Vitest pool:
  - `tests/integration.test.ts` (2/2): `/mcp` `401` challenge, authenticated `tools/list`, and cross-company isolation + admin role enforcement over real HTTP JSON-RPC.
  - `tests/security.test.ts` (6/6): Token audience/issuer, per-tool scopes, sealed `requestState` elicitation, mid-run removal, prompt-injection wrapping, and Forced RLS audit logs.
  - `tests/events.test.ts` (2/2): Cross-tenant event isolation and duplicate delivery idempotency.
- **Evals (`npm run evals`):** 30-prompt eval suite in `evals/prompts.json` (`evals/run-evals.mjs`, `30/30` in `offline-contract-check` mode; supports live Claude API MCP connector mode when `ANTHROPIC_API_KEY` is set) with results in `evals/RESULTS.md`.
- **Observability:** Structured JSON tool-call logs (`src/observability.ts`) and Cloudflare Workers Logs + Traces (`wrangler.jsonc`), documented in `OBSERVABILITY.md`.
- **CI:** `.github/workflows/ci.yml` runs `typecheck`, `evals`, and `test` on push.

