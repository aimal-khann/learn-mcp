import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { createAuth } from "./auth";
import type { Env } from "./env";
import { renderConsentPage, renderLoginPage } from "./pages";
import {
  createOrder,
  forTenant,
  getSalesSummary,
  listOrders,
} from "./sales";
import { authenticateMcpRequest, type CallerContext } from "./tenant";

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, DELETE, OPTIONS",
  );
  headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Accept, MCP-Protocol-Version",
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function createServer(env: Env, caller: CallerContext): McpServer {
  const server = new McpServer({
    name: "stockroom-production-mcp",
    version: "0.6.0",
  });

  server.registerTool(
    "list_orders",
    {
      title: "List Orders (Paginated)",
      description:
        "List orders for the signed-in user's company with optional filters (customerId, productId, status, startDate, endDate) and cursor pagination. Always use nextCursor to page through more orders.",
      inputSchema: {
        customerId: z.string().max(64).optional().describe("Filter by customer ID (e.g. CUST-01)"),
        productId: z.string().max(64).optional().describe("Filter by product ID (e.g. PROD-01)"),
        status: z.enum(["paid", "pending", "refunded"]).optional().describe("Filter by order status"),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive start date YYYY-MM-DD"),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive end date YYYY-MM-DD"),
        cursor: z.string().max(128).optional().describe("Cursor returned by the previous page"),
        limit: z.number().int().min(1).max(25).optional().describe("Page size (default 5, max 25)"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const page = await forTenant(env, caller.orgId, (client) =>
        listOrders(client, caller.orgId, args),
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: caller.orgName,
                viaHyperdrive: Boolean(env.HYPERDRIVE),
                ...page,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get Sales Summary",
      description:
        "Summarize paid sales for the signed-in user's company grouped by month, product, or customer. Also returns valid customer_id and product_id values for filtering or creating orders.",
      inputSchema: {
        groupBy: z
          .enum(["month", "product", "customer"])
          .describe("Dimension to summarize by"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ groupBy }) => {
      const rows = await forTenant(env, caller.orgId, (client) =>
        getSalesSummary(client, caller.orgId, groupBy),
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: caller.orgName,
                groupBy,
                viaHyperdrive: Boolean(env.HYPERDRIVE),
                rows,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create Order",
      description:
        "Create a new order and its line items in a single atomic transaction for the signed-in user's company, copying each product's current catalog_price into unit_price.",
      inputSchema: {
        customerId: z.string().min(1).max(64).describe("Customer ID (e.g. CUST-01)"),
        orderDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Order date YYYY-MM-DD (defaults to today)"),
        status: z
          .enum(["paid", "pending"])
          .optional()
          .describe("Initial order status (default paid)"),
        items: z
          .array(
            z.object({
              productId: z.string().min(1).max(64),
              quantity: z.number().int().min(1).max(10_000),
            }),
          )
          .min(1)
          .max(20)
          .describe("Line items to include in the order"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      try {
        const created = await forTenant(env, caller.orgId, (client) =>
          createOrder(client, caller.orgId, args),
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  company: caller.orgName,
                  viaHyperdrive: Boolean(env.HYPERDRIVE),
                  created,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to create order.",
            },
          ],
        };
      }
    },
  );

  return server;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (request.method === "OPTIONS") {
      return withCors(new Response(null, { status: 204 }));
    }

    const url = new URL(request.url);
    const baseUrl = env.BETTER_AUTH_URL || url.origin;

    if (url.pathname === "/healthz") {
      return withCors(
        Response.json({
          ok: true,
          step: "06-neon-production",
          hyperdrive: Boolean(env.HYPERDRIVE),
        }),
      );
    }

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

    if (url.pathname.startsWith("/api/auth/")) {
      const auth = createAuth(env, url.origin);
      const res = await auth.handler(request);
      return withCors(res);
    }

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

      const mcpHandler = createMcpHandler(
        () => createServer(env, authResult.caller),
        { route: "/mcp" },
      );

      const res = await mcpHandler(request, env, ctx);
      return withCors(res);
    }

    return withCors(
      Response.json({ error: "Not found" }, { status: 404 }),
    );
  },
};
