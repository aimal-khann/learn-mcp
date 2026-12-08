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


## Reflection
- **What I learned:** Gating production behind workflow_dispatch after staging checks pass, plus ersions:production and ollback:production, makes releases predictable.
- **What was hard & how I fixed it:** Keeping staging and production Workers cleanly configured in wrangler.jsonc and verifying the 4-part cross-client checklist in Claude and ChatGPT.
- **What I'll learn next:** Composing all widgets into an intent-driven Generative UI executive dashboard.
