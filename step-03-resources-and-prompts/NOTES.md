Live MCP URL: `https://learn-mcp-step-03.aimal-khan.workers.dev/mcp`

# Step 03 Notes: Resources and Prompts

## What Was Built
- Extended Step 02 (`learn-mcp-step-03`) with all three MCP primitives:
  - **Tools** (model-controlled): `list_notes`, `get_note`, `create_note`, `delete_note`
  - **Resources** (app/user-controlled): `note://{id}` resource template (`resources/list` + `resources/read`) plus `notify.resourcesChanged()` on note creation/deletion
  - **Prompt** (user-controlled): `summarize_notes` with optional `tag` argument (`prompts/list` + `prompts/get`)

## Feature-by-Feature Primitive Choice
- **`list_notes`, `get_note`, `create_note`, `delete_note` → Tools:** The model needs to search, create, and delete notes dynamically during conversation.
- **`note://{id}` → Resource Template:** Read-only account notes with a stable URI that a user or host app can intentionally attach to a chat as context.
- **`summarize_notes` → Prompt:** A repeatable user-triggered workflow template.

## Why List-Changed Notifications Only Reach Active Streams
In a stateless Cloudflare Worker (`createMcpHandler`), `notify.resourcesChanged()` publishes `notifications/resources/list_changed` to clients with an open `subscriptions/listen` stream on that handler instance. Because stateless HTTP requests finish immediately, disconnected clients simply fetch the latest list on their next `resources/list` call—which is expected for this step.

## Why Prompts Are Rarely Used Today vs. Skills over MCP (Step 10)
- **MCP Prompts** require the *user* to know the slash command exists and manually pick it; client UI support also varies across hosts.
- **Skills over MCP** (Step 10) are discovered and loaded *by the model* on demand (`skills/list`, `skills/get`, `skill://` resources), work consistently with progressive disclosure, and can be tailored per authenticated company.

## Client Support Status (Claude & ChatGPT)
- **Claude (`claude.ai`):** Supports tools, `note://{id}` resources, and the `summarize_notes` prompt directly in the chat `+` menu.
- **ChatGPT (Custom MCP):** Connects to `learn-mcp-step-03` and calls the notes tools, while MCP Resources and Prompts are not yet surfaced in ChatGPT's chat UI (verified via MCP Inspector).


## Reflection
- **What I learned:** Tools are model-controlled, Resources are app/user-attached (
ote://{id}), and Prompts are user-invoked templates.
- **What was hard & how I fixed it:** Client differences between Claude and ChatGPT for Resources/Prompts; verified protocol behavior via Vitest and documented client support.
- **What I'll learn next:** Protecting /mcp with OAuth 2.1, Better Auth, and D1 tenant isolation.
