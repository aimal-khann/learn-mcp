import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import {
  McpServer,
  ResourceTemplate,
  type ServerNotifier,
} from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { createAuth } from "./auth";
import { renderConsentPage, renderLoginPage } from "./pages";
import { authenticateMcpRequest, type CallerContext } from "./tenant";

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
  orgId: string;
  userId: string;
  accountName: string;
  category: NoteCategoryType;
  content: string;
  createdAt: string;
}

function userNotesPrefix(caller: CallerContext): string {
  return `org:${caller.orgId}:user:${caller.userId}:note:`;
}

function noteKey(caller: CallerContext, id: string): string {
  return `${userNotesPrefix(caller)}${id}`;
}

async function listUserNotes(
  env: Env,
  caller: CallerContext,
): Promise<NoteRecord[]> {
  const listed = await env.NOTES.list({
    prefix: userNotesPrefix(caller),
    limit: 100,
  });
  const raw = await Promise.all(
    listed.keys.map((k) => env.NOTES.get<NoteRecord>(k.name, "json")),
  );
  return raw
    .filter((n): n is NoteRecord => n !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  headers.set(
    "access-control-allow-headers",
    "Content-Type, Authorization, Accept, MCP-Protocol-Version",
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function createServer(
  env: Env,
  caller: CallerContext,
  notify?: ServerNotifier,
): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-04",
    version: "0.4.0",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List My Account Notes",
      description:
        "List your own saved sales account notes inside your company. Use this before get_note or delete_note when you do not yet know the note's ID.",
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
      let notes = await listUserNotes(env, caller);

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
                ? `No notes found for your account in ${caller.orgName}.`
                : `Found ${sliced.length} note(s) in ${caller.orgName}: ${sliced
                    .map((n) => `[${n.id}] ${n.accountName} (${n.category})`)
                    .join("; ")}`,
          },
        ],
        structuredContent: {
          orgId: caller.orgId,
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
      title: "Get My Account Note",
      description:
        "Fetch one of your own account notes by its exact ID. If you do not have the ID, call list_notes first.",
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
      const note = await env.NOTES.get<NoteRecord>(noteKey(caller, id), "json");
      if (!note) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Note "${id}" was not found. Call list_notes first to see your available note IDs.`,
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
        "Save a new sales rep account note scoped to your signed-in user and company.",
      inputSchema: {
        accountName: z
          .string()
          .trim()
          .min(1, "Account name is required")
          .max(120)
          .describe("Customer company or account name, e.g. 'Karachi Foods'"),
        category: NoteCategory.default("general").describe(
          "Category of the note: follow-up, pricing, complaint, order, or general",
        ),
        content: z
          .string()
          .trim()
          .min(3, "Note content must be at least 3 characters")
          .max(1000)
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
        orgId: caller.orgId,
        userId: caller.userId,
        accountName,
        category,
        content,
        createdAt: new Date().toISOString(),
      };

      await env.NOTES.put(noteKey(caller, id), JSON.stringify(note));
      notify?.resourcesChanged();

      return {
        content: [
          {
            type: "text",
            text: `Saved note ${note.id} for ${note.accountName} (${note.category}) in ${caller.orgName}.`,
          },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete My Account Note",
      description:
        "Permanently delete one of your own account notes by its exact ID.",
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
      const existing = await env.NOTES.get<NoteRecord>(
        noteKey(caller, id),
        "json",
      );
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

      await env.NOTES.delete(noteKey(caller, id));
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

  // Admin-only tool demonstrating per-request role enforcement from D1.
  server.registerTool(
    "list_company_members",
    {
      title: "List Company Members (Admin Only)",
      description:
        "List all members and their roles in your signed-in company. Requires the admin or owner role.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => {
      if (caller.role !== "admin" && caller.role !== "owner") {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Forbidden (403): Your role is "${caller.role}". Only company admins can list company members.`,
            },
          ],
        };
      }

      const rows = await env.AUTH_DB.prepare(
        `SELECT u.id AS userId, u.name AS name, u.email AS email, m.role AS role
         FROM member m
         JOIN user u ON u.id = m.userId
         WHERE m.organizationId = ?
         ORDER BY m.createdAt ASC`,
      )
        .bind(caller.orgId)
        .all<{ userId: string; name: string; email: string; role: string }>();

      const members = rows.results ?? [];

      return {
        content: [
          {
            type: "text" as const,
            text: `Members of ${caller.orgName} (${members.length}): ${members
              .map((m) => `${m.name} <${m.email}> (${m.role})`)
              .join(", ")}`,
          },
        ],
        structuredContent: {
          orgId: caller.orgId,
          orgName: caller.orgName,
          members,
        },
      };
    },
  );

  server.registerResource(
    "account-note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const notes = await listUserNotes(env, caller);
        return {
          resources: notes.map((n) => ({
            uri: `note://${n.id}`,
            name: `${n.accountName} (${n.category})`,
            title: `${n.accountName} — ${n.category}`,
            description: `Account note ${n.id} in ${caller.orgName}`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Account Note",
      description: "Read-only sales account note scoped to the signed-in user",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const rawId = variables.id;
      const id = Array.isArray(rawId) ? rawId[0] : rawId;
      const note = id
        ? await env.NOTES.get<NoteRecord>(noteKey(caller, id), "json")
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
              `Company: ${caller.orgName} (${caller.orgId})`,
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

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize Account Notes",
      description:
        "Generate a weekly summary of your own Stockroom account notes.",
      argsSchema: {
        tag: z
          .string()
          .trim()
          .optional()
          .describe("Optional category tag to focus on"),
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
              text: `Prepare a weekly sales summary of my account notes in ${caller.orgName} (${focus}) using list_notes and get_note.`,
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
    if (request.method === "OPTIONS") {
      return withCors(new Response(null, { status: 204 }));
    }

    const url = new URL(request.url);
    const baseUrl = env.BETTER_AUTH_URL || url.origin;

    // 1. OAuth Protected Resource Metadata (RFC 9728)
    if (
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return withCors(
        Response.json({
          resource: `${baseUrl}/mcp`,
          authorization_servers: [`${baseUrl}/api/auth`],
          bearer_methods_supported: ["header"],
          scopes_supported: ["openid", "profile", "email", "offline_access"],
        }),
      );
    }

    // 2. OAuth Authorization Server & OIDC Discovery Metadata
    if (
      url.pathname === "/.well-known/oauth-authorization-server" ||
      url.pathname === "/.well-known/oauth-authorization-server/api/auth"
    ) {
      const auth = createAuth(env, url.origin);
      const res = await oauthProviderAuthServerMetadata(auth)(request);
      return withCors(res);
    }

    if (
      url.pathname === "/.well-known/openid-configuration" ||
      url.pathname === "/.well-known/openid-configuration/api/auth" ||
      url.pathname === "/api/auth/.well-known/openid-configuration"
    ) {
      const auth = createAuth(env, url.origin);
      const res = await oauthProviderOpenIdConfigMetadata(auth)(request);
      return withCors(res);
    }

    // 3. Built-in Login & Consent Pages for Claude / ChatGPT OAuth flow
    if (url.pathname === "/login") {
      return new Response(renderLoginPage(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    if (url.pathname === "/consent") {
      const scopes = url.searchParams.get("scope") ?? "openid profile email";
      return new Response(renderConsentPage(scopes), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    // 4. Better Auth Endpoints (/api/auth/*)
    if (url.pathname.startsWith("/api/auth/")) {
      const auth = createAuth(env, url.origin);
      const res = await auth.handler(request);
      return withCors(res);
    }

    // 5. Protected MCP Endpoint (/mcp)
    if (url.pathname === "/mcp") {
      const authResult = await authenticateMcpRequest(
        request,
        env.AUTH_DB,
        baseUrl,
      );

      if (!authResult.ok) {
        const headers: Record<string, string> = {
          "content-type": "application/json",
        };
        if (authResult.wwwAuthenticate) {
          headers["www-authenticate"] = authResult.wwwAuthenticate;
        }
        return withCors(
          new Response(JSON.stringify({ error: authResult.error }), {
            status: authResult.status,
            headers,
          }),
        );
      }

      let notifyRef: ServerNotifier | undefined;
      const mcpHandler = createMcpHandler(
        () => createServer(env, authResult.caller, notifyRef),
        { route: "/mcp" },
      );
      notifyRef = mcpHandler.notify;

      const res = await mcpHandler(request, env, ctx);
      return withCors(res);
    }

    return new Response("Not Found. Connect an MCP client to /mcp.", {
      status: 404,
    });
  },
};
