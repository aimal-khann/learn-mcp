Live MCP URL: `https://learn-mcp-step-01.aimal-khan.workers.dev/mcp`

# Step 01 Notes: Minimal Remote MCP Server

## What Was Built
- A stateless remote MCP server on Cloudflare Workers (`learn-mcp-step-01`) serving `/mcp` over Streamable HTTP.
- Uses Cloudflare's `createMcpHandler` (`agents/mcp/server`) created once at module level, with a factory function (`createServer()`) that builds a fresh `McpServer` (`@modelcontextprotocol/server` v2) on every request. No request state is kept in module scope.
- Two tools:
  - `greet`: requires a non-empty `name` string (1–100 chars) and returns a greeting.
  - `get_time`: accepts an optional IANA `timezone` (defaults to `UTC`) and returns a recoverable `isError: true` message if the timezone is invalid.

## Why `createServer()` Runs Per Request
If `McpServer` were created once at module level, concurrent requests could share or overwrite per-request transport/context state. Building a fresh `McpServer` inside the factory guarantees complete request isolation across concurrent calls.

## Commands
Run from `step-01-hello-world/`:
- **Type-check:** `npm run typecheck` (`wrangler types && tsc`)
- **Run tests:** `npm test` (Vitest + Cloudflare Workers pool, including 20 concurrent `greet` calls)
- **Run locally:** `npm run dev` (serves `http://localhost:8787/mcp`)
- **Inspect locally:** `npx @modelcontextprotocol/inspector` → connect to `http://localhost:8787/mcp` (Streamable HTTP)
- **Deploy to Cloudflare:** `npx wrangler login` (first time), then `npm run deploy`


## Reflection
- **What I learned:** Creating a fresh McpServer per request inside createMcpHandler keeps Workers stateless and safe under concurrent tool calls.
- **What was hard & how I fixed it:** Configuring Vitest with @cloudflare/vitest-pool-workers and TypeScript 7 bindings; pinned exact @types/node and wrangler types checks.
- **What I'll learn next:** Designing stateful toolsets with structured schemas, annotations, and KV storage.
