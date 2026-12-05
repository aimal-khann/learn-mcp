https://learn-mcp-step-16.aimal-khan.workers.dev/mcp

# Step 16: Security Hardening for MCP Servers

## Security Hardening Summary
- **Threat Model & Rotation:** Documented in `SECURITY.md` (ranked risks, mitigations, proof tests, and rotation procedures for `BETTER_AUTH_SECRET`, `ELICITATION_HMAC_SECRET`, and `DATABASE_URL`).
- **Token Audience & Scopes (`src/tenant.ts`, `src/security.ts`):** Every JWT/OAuth token is verified against D1 `jwks`/`oauthAccessToken`, `issuer`, `aud` (must match `https://learn-mcp-step-16.aimal-khan.workers.dev` or `/mcp`), and `exp`. Per-tool scopes and admin role checks (`checkToolAuthorization`) return clear `401`/`403` responses.
- **Elicitation & Sealed `requestState`:** Destructive tools (`remove_member`, `clear_draft`, `cancel_task`) require form-mode elicitation (`input_required`) + HMAC-SHA256 sealed `requestState` bound to `(orgId, userId, toolName, argsHash, exp)` with two-call fallback.
- **Prompt Injection & Secret Hygiene:** Policy passages and event payloads are wrapped with `wrapUntrustedData()` (`<untrusted_data>`), and errors are sanitized via `sanitizeErrorForClient()`.
- **Run-Time Authority & Audit Log:** Background consumers/workflows/tasks re-check D1 `member` before acting. All tool calls are logged to `audit_logs` (`015_audit_logs.sql`, Forced RLS) without secrets or PII.

## Tests
- `npm test`: **2 test files, 8/8 tests passed** (`tests/security.test.ts` 6/6, `tests/events.test.ts` 2/2).

