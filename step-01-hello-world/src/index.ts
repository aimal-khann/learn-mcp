import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

/**
 * Factory that builds a fresh McpServer instance for a single request.
 * Keeping this inside the factory ensures no request state is shared in module scope.
 */
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  server.registerTool(
    "greet",
    {
      title: "Greet User",
      description:
        "Return a friendly greeting for a person by name. Use when the user asks to say hello or greet someone.",
      inputSchema: {
        name: z
          .string()
          .trim()
          .min(1, "Name cannot be empty")
          .max(100, "Name must be 100 characters or fewer")
          .describe("The name of the person to greet"),
      },
    },
    async ({ name }) => {
      return {
        content: [
          {
            type: "text",
            text: `Hello, ${name}! Welcome to Stockroom's remote MCP server.`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get Current Time",
      description:
        "Return the current date and time, optionally formatted for a specific IANA timezone (for example 'Asia/Karachi' or 'America/New_York'). Defaults to UTC.",
      inputSchema: {
        timezone: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .optional()
          .describe("Optional IANA timezone name, e.g. 'Asia/Karachi' or 'UTC'"),
      },
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";
      try {
        const formatted = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());

        return {
          content: [
            {
              type: "text",
              text: `Current time in ${tz}: ${formatted}`,
            },
          ],
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid IANA timezone "${tz}". Please provide a valid timezone such as "UTC", "Asia/Karachi", or "Europe/London".`,
            },
          ],
        };
      }
    },
  );

  return server;
}

// Created once at module level; invokes createServer() per incoming /mcp request.
const mcpHandler = createMcpHandler(() => createServer(), {
  route: "/mcp",
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("Not Found. Connect an MCP client to /mcp.", {
      status: 404,
    });
  },
};

