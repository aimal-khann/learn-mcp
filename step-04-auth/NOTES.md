Live MCP URL: `https://learn-mcp-step-04.aimal-khan.workers.dev/mcp`
Project Defence Video: *(add unlisted YouTube / Loom / Google Drive link here after recording)*

# Step 04 Notes: Authorization with Better Auth and D1

## What Was Built
- Protected `/mcp` with OAuth 2.1 using **Better Auth (`@better-auth/oauth-provider`)**, `jwt()`, `organization()`, and **Cloudflare D1 (`AUTH_DB`)**.
- Exposed RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource`), OAuth Authorization Server Metadata (`/.well-known/oauth-authorization-server`), OIDC discovery (`/.well-known/openid-configuration`), plus built-in `/login` and `/consent` UI pages.
- Automatically creates a personal company (`organization` + `member` with `admin` role) on a user's first sign-up.
- Scoped every KV note key by company and user: `org:<orgId>:user:<userId>:note:<noteId>`.
- Added an admin-only `list_company_members` tool that returns a `403` error for non-admins.

## Client Registration & Discovery
- Dynamic Client Registration (`allowDynamicClientRegistration: true`) is enabled so both Claude and ChatGPT can register automatically.
- Every `/mcp` request verifies the Bearer token locally against D1 (`jwks` for JWTs / `oauthAccessToken` for opaque tokens) and re-queries the `member` table in D1 to resolve `{ userId, orgId, orgName, role }`.

## Enterprise-Managed Authorization vs. SSO
- **Company SSO (`@better-auth/sso`):** An employee signs in interactively with their company's Okta/Entra ID account and clicks consent for the MCP connector.
- **Enterprise-Managed Authorization:** An IT admin authorizes the MCP server once at the identity provider level; the IdP issues an ID-JAG assertion that our auth server validates (keys, issuer, audience, expiry) and exchanges for an access token with no per-user consent screen.

