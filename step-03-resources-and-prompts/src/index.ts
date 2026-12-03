import {
  McpServer,
  ResourceTemplate,
  type ServerNotifier,
} from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

const NOTE_PREFIX = "note:";

const NoteCategory = z.enum([
  "follow-up",
  "pricing",
  "complaint",
  "order",
  "general",
]);

type NoteCategoryType = z.infer<typeof NoteCategory>;

interface NoteRecord {
  id: string;
  accountName: string;
  category: NoteCategoryType;
  content: string;
  createdAt: string;
}

function noteKey(id: string): string {
  return `${NOTE_PREFIX}${id}`;
}

async function listAllNotes(env: Env): Promise<NoteRecord[]> {
  const listed = await env.NOTES.list({ prefix: NOTE_PREFIX, limit: 100 });
  const raw = await Promise.all(
    listed.keys.map((k) => env.NOTES.get<NoteRecord>(k.name, "json")),
  );
  return raw
    .filter((n): n is NoteRecord => n !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Factory creating a fresh McpServer per request so no request state is kept in memory.
 * Exposes all three MCP primitives: Tools (model-controlled), Resources (app/user-controlled),
 * and Prompts (user-controlled).
 */
function createServer(env: Env, notify?: ServerNotifier): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-03",
    version: "0.3.0",
  });

  // ---------------------------------------------------------------------------
  // 1. TOOLS (Model-controlled actions)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "list_notes",
    {
      title: "List Account Notes",
      description:
        "List saved sales account notes, optionally filtered by category or account name. Use this before get_note or delete_note when you do not yet know the note's ID.",
      inputSchema: {
        category: NoteCategory.optional().describe(
          "Optional category filter: follow-up, pricing, complaint, order, or general",
        ),
        accountQuery: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("Optional case-insensitive substring to match against accountName"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum number of notes to return (1-50, default 20)"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ category, accountQuery, limit }) => {
      const maxResults = limit ?? 20;
      let notes = await listAllNotes(env);

      if (category) {
        notes = notes.filter((n) => n.category === category);
      }
      if (accountQuery) {
        const needle = accountQuery.toLowerCase();
        notes = notes.filter((n) =>
          n.accountName.toLowerCase().includes(needle),
        );
      }

      const sliced = notes.slice(0, maxResults);

      return {
        content: [
          {
            type: "text",
            text:
              sliced.length === 0
                ? "No matching account notes found."
                : `Found ${sliced.length} note(s): ${sliced
                    .map((n) => `[${n.id}] ${n.accountName} (${n.category})`)
                    .join("; ")}`,
          },
        ],
        structuredContent: {
          count: sliced.length,
          totalMatched: notes.length,
          notes: sliced,
        },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get Account Note",
      description:
        "Fetch the full details of a single account note by its exact ID. If you do not have the ID, call list_notes first.",
      inputSchema: {
        id: z
          .string()
          .trim()
          .min(1, "Note ID is required")
          .max(64)
          .describe("The exact note ID returned by create_note or list_notes"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ id }) => {
      const note = await env.NOTES.get<NoteRecord>(noteKey(id), "json");
      if (!note) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Note "${id}" was not found. Call list_notes first to see available note IDs.`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Note ${note.id} for ${note.accountName} [${note.category}]: ${note.content}`,
          },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create Account Note",
      description:
        "Save a new sales rep account note in Workers KV. Use this whenever a rep records a call, follow-up, pricing request, complaint, or order note for a customer account.",
      inputSchema: {
        accountName: z
          .string()
          .trim()
          .min(1, "Account name is required")
          .max(120, "Account name must be 120 characters or fewer")
          .describe("Customer company or account name, e.g. 'Karachi Foods'"),
        category: NoteCategory.default("general").describe(
          "Category of the note: follow-up, pricing, complaint, order, or general",
        ),
        content: z
          .string()
          .trim()
          .min(3, "Note content must be at least 3 characters")
          .max(1000, "Note content must be 1000 characters or fewer")
          .describe("The note body describing what happened or what is needed next"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ accountName, category, content }) => {
      const id = crypto.randomUUID().slice(0, 8);
      const note: NoteRecord = {
        id,
        accountName,
        category,
        content,
        createdAt: new Date().toISOString(),
      };

      await env.NOTES.put(noteKey(id), JSON.stringify(note));
      notify?.resourcesChanged();

      return {
        content: [
          {
            type: "text",
            text: `Saved note ${note.id} for ${note.accountName} (${note.category}).`,
          },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete Account Note",
      description:
        "Permanently delete an account note by its exact ID. Only call this when the user explicitly asks to delete a specific note.",
      inputSchema: {
        id: z
          .string()
          .trim()
          .min(1, "Note ID is required")
          .max(64)
          .describe("The exact ID of the note to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ id }) => {
      const existing = await env.NOTES.get<NoteRecord>(noteKey(id), "json");
      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Cannot delete note "${id}" because it does not exist. Call list_notes to verify valid note IDs.`,
            },
          ],
        };
      }

      await env.NOTES.delete(noteKey(id));
      notify?.resourcesChanged();

      return {
        content: [
          {
            type: "text",
            text: `Deleted note ${id} for ${existing.accountName}.`,
          },
        ],
        structuredContent: {
          deleted: true,
          id,
          accountName: existing.accountName,
        },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // 2. RESOURCES (App/user-controlled read-only data at note://{id})
  // ---------------------------------------------------------------------------
  server.registerResource(
    "account-note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const notes = await listAllNotes(env);
        return {
          resources: notes.map((n) => ({
            uri: `note://${n.id}`,
            name: `${n.accountName} (${n.category})`,
            title: `${n.accountName} — ${n.category}`,
            description: `Account note ${n.id} created on ${n.createdAt}`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Account Note",
      description: "Read-only sales account note stored in Stockroom KV",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const rawId = variables.id;
      const id = Array.isArray(rawId) ? rawId[0] : rawId;
      const note = id
        ? await env.NOTES.get<NoteRecord>(noteKey(id), "json")
        : null;

      if (!note) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/plain",
              text: `Note "${id ?? ""}" not found.`,
            },
          ],
        };
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: [
              `Account: ${note.accountName}`,
              `Category: ${note.category}`,
              `Created: ${note.createdAt}`,
              `ID: ${note.id}`,
              "",
              note.content,
            ].join("\n"),
          },
        ],
      };
    },
  );

  // ---------------------------------------------------------------------------
  // 3. PROMPTS (User-controlled message template)
  // ---------------------------------------------------------------------------
  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize Account Notes",
      description:
        "Generate a structured weekly sales summary of Stockroom account notes, optionally filtered by category/tag.",
      argsSchema: {
        tag: z
          .string()
          .trim()
          .optional()
          .describe(
            "Optional category tag to focus on (follow-up, pricing, complaint, order, general)",
          ),
      },
    },
    async ({ tag }) => {
      const focus = tag
        ? `filtered to category "${tag}"`
        : "across all categories";

      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Please prepare a clear weekly sales summary of Stockroom's account notes (${focus}).`,
                "Use the list_notes tool (or any attached note://{id} resources) and call get_note for any note needing full context.",
                "Group the summary by account, highlight urgent follow-ups, pricing requests, and complaints, and list concrete next actions.",
              ].join(" "),
            },
          },
        ],
      };
    },
  );

  return server;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      let notifyRef: ServerNotifier | undefined;
      const mcpHandler = createMcpHandler(() => createServer(env, notifyRef), {
        route: "/mcp",
      });
      notifyRef = mcpHandler.notify;
      return mcpHandler(request, env, ctx);
    }
    return new Response("Not Found. Connect an MCP client to /mcp.", {
      status: 404,
    });
  },
};

