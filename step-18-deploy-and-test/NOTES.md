https://learn-mcp-step-18.aimal-khan.workers.dev/mcp

# Step 18: Deploying and Testing on claude.ai, Claude Desktop and ChatGPT

## Environments
- **Production:** `https://learn-mcp-step-18.aimal-khan.workers.dev/mcp` (`npm run deploy:production`)
- **Staging:** `https://learn-mcp-step-18-staging.aimal-khan.workers.dev/mcp` (`npm run deploy:staging`)
- **CI/CD:** `.github/workflows/ci.yml` gates staging and production deploys on `typecheck`, `evals` (`30/30`), and `test` (`10/10`).
- **Release & Rollback:** Documented in `RELEASE.md` (versioned deploys + instant `wrangler rollback --env production -y`, verified via practice rollback).
- **Cross-Client Test Plan:** Documented in `TEST_PLAN.md` covering `claude.ai`, Claude Desktop, and ChatGPT.

## Project Defence Video
- Pending recording.

