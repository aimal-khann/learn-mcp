Live MCP URL: `https://learn-mcp-step-02.aimal-khan.workers.dev/mcp`

# Step 02 Notes: Designing Good Tools

## What Was Built
- Refactored Step 01 into a sales account notes MCP server (`learn-mcp-step-02`) backed by Cloudflare Workers KV (`NOTES`).
- Four tools: `list_notes`, `get_note`, `create_note`, and `delete_note`, each with strict Zod input schemas, `structuredContent` alongside text summaries, tool annotations (`readOnlyHint`, `destructiveHint`), and recoverable `isError: true` error messages.
- Added [`src/bad-tool-example.ts`](src/bad-tool-example.ts) and [`TOOL_DESIGN_COMPARISON.md`](TOOL_DESIGN_COMPARISON.md) comparing a vague/loose tool against the production design.

## Why Workers KV Instead of Module Memory
Cloudflare Workers run across many isolated instances globally and can recycle at any time. Storing notes in module-level memory would lose notes between requests or return different notes depending on which edge isolate handles the call. Workers KV gives every isolate a shared store.

## How Annotations Help Clients
- `readOnlyHint: true` on `list_notes` and `get_note` lets Claude and ChatGPT auto-run safe reads without unnecessary permission prompts.
- `destructiveHint: true` on `delete_note` signals the host to ask the user for confirmation before deleting data.

## Commands
- `npm run typecheck` — `wrangler types && tsc`
- `npm test` — Vitest Workers pool suite (`test/notes.test.ts`)
- `npm run dev` — Local server at `http://127.0.0.1:8787/mcp`
- `npx wrangler kv namespace create NOTES` — Create KV namespace before first deploy (paste returned `id` into `wrangler.jsonc`)
- `npm run deploy` — Deploy `learn-mcp-step-02`


## Reflection
- **What I learned:** Tool descriptions, Zod enums, structuredContent, and eadOnlyHint/destructiveHint annotations directly improve how models pick and call tools.
- **What was hard & how I fixed it:** Avoiding vague multi-purpose tools; split CRUD operations cleanly and compared them against egisterBadNoteTool.
- **What I'll learn next:** Exposing data via MCP Resources (
ote://{id}) and reusable Prompts.
