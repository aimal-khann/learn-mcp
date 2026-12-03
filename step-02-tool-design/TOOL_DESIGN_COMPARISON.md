# Bad vs. Good MCP Tool Design Comparison

This comparison contrasts the deliberately bad tool in [`src/bad-tool-example.ts`](src/bad-tool-example.ts) (`do_note`) against the production notes toolset in [`src/index.ts`](src/index.ts) (`list_notes`, `get_note`, `create_note`, `delete_note`).

| Dimension | Bad Design (`do_note`) | Good Design (`list_notes`, `get_note`, `create_note`, `delete_note`) | Why It Matters |
| :--- | :--- | :--- | :--- |
| **Granularity & Naming** | One vague `do_note` tool for everything | Four focused, verb-noun tools | Models pick the right tool when each action has a clear, distinct name. |
| **Descriptions** | None | Explains *what* it does, *when* to use it, and *how* to chain (`list_notes` before `get_note`) | Descriptions are the model's only documentation—it never reads your code. |
| **Input Schema** | Loose optional `z.string()` with no limits or enums | Strict Zod schemas with `.min()`, `.max()`, `NoteCategory` enum, and `.describe()` | Prevents hallucinated arguments and catches invalid inputs before execution. |
| **Annotations** | None | `readOnlyHint: true` on reads; `destructiveHint: true` on `delete_note` | Hosts (Claude/ChatGPT) can auto-run safe reads while asking user confirmation before deletes. |
| **Output Format** | Raw JSON string text only | Human-readable summary + `structuredContent` | Both the user/model and downstream UI widgets can reliably parse the result. |
| **Error Handling** | `throw new Error("Missing")` (opaque crash) | `isError: true` with next-step guidance (*"Call list_notes first..."*) | The model reads recoverable errors and self-corrects on the next turn. |

