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
  answerBusinessQuestion,
  BUSINESS_QUESTIONS,
  COMPARE_QUESTIONS,
  compareDesigns,
  createSql,
  describeSchema,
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
    name: "stockroom-sales-mcp",
    version: "0.5.0",
  });

  server.registerTool(
    "describe_schema",
    {
      title: "Describe Sales Schema",
      description:
        "Inspect the relational sales database schema in Neon Postgres, including tables, columns, primary/foreign keys, constraints, and how staging.flat_sales was normalized through 1NF, 2NF, and 3NF. Use this when the user asks how the database is structured or why tables are designed this way.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const sql = createSql(env.DATABASE_URL);
      const schema = await describeSchema(sql);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: caller.orgName,
                orgId: caller.orgId,
                ...schema,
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
    "answer_business_question",
    {
      title: "Answer Business Question",
      description:
        "Run one of ten fixed, read-only parameterized SQL queries against the normalized 3NF sales tables (customers, categories, products, orders, order_items) scoped strictly to the signed-in user's company. Use this for revenue, top products, best customers, city sales, and order history.",
      inputSchema: {
        question: z
          .enum(BUSINESS_QUESTIONS)
          .describe("The named business question to answer"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum rows to return (default 10)"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ question, limit }) => {
      const sql = createSql(env.DATABASE_URL);
      const rows = await answerBusinessQuestion(
        sql,
        caller.orgId,
        question,
        limit ?? 10,
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: caller.orgName,
                orgId: caller.orgId,
                question,
                rowCount: rows.length,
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
    "compare_designs",
    {
      title: "Compare Flat vs 3NF Designs",
      description:
        "Compare the messy staging.flat_sales spreadsheet against the normalized 3NF tables for a given question (customer_cities, revenue_by_product, or total_revenue) and show the exact anomalies (duplicate cities, multi-product cells, and catalog price drift) that normalization prevents.",
      inputSchema: {
        question: z
          .enum(COMPARE_QUESTIONS)
          .describe("Which comparison to run between staging.flat_sales and 3NF"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const sql = createSql(env.DATABASE_URL);
      const comparison = await compareDesigns(sql, caller.orgId, question);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: caller.orgName,
                orgId: caller.orgId,
                ...comparison,
              },
              null,
              2,
            ),
          },
        ],
      };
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
      return withCors(Response.json({ ok: true, step: "05-relational-databases" }));
    }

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

    // 3. Built-in Login & Consent Pages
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

