import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function mcpCallWithToken(
  token: string,
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<{ status: number; body: JsonRpcResponse }> {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return { status: res.status, body: (await res.json()) as JsonRpcResponse };
  }
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new Error(`No data line in SSE response: ${text}`);
  }
  return {
    status: res.status,
    body: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
  };
}

describe("step-04-auth OAuth, D1, and tenant/user isolation", () => {
  const adminToken = "test-opaque-token-admin";
  const memberToken = "test-opaque-token-member";

  beforeAll(async () => {
    // Apply Better Auth D1 schema to the test D1 instance.
    const statements = migrationSql
      .split(/;\s*\n/)
      .map((s: string) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }

    const now = Date.now();
    const future = now + 3600_000;

    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("user_admin", "Admin Ali", "ali@acme.com", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("user_member", "Member Sara", "sara@acme.com", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind("org_acme", "Acme Distributors", "acme", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_1", "org_acme", "user_admin", "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_2", "org_acme", "user_member", "member", now),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthClient (id, clientId, redirectUris, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("oc_1", "test-client", '["https://claude.ai/api/mcp/auth_callback"]', now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, expiresAt, createdAt, scopes) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("tok_1", adminToken, "test-client", "user_admin", future, now, "openid"),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, expiresAt, createdAt, scopes) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("tok_2", memberToken, "test-client", "user_member", future, now, "openid"),
    ]);
  });

  it("rejects unauthenticated /mcp requests with 401 and discovery WWW-Authenticate", async () => {
    const res = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    const wwwAuth = res.headers.get("www-authenticate") ?? "";
    expect(wwwAuth).toContain("oauth-protected-resource");
  });

  it("serves OAuth Protected Resource and Authorization Server metadata", async () => {
    const prm = await SELF.fetch(
      "https://example.com/.well-known/oauth-protected-resource",
    );
    expect(prm.status).toBe(200);
    const prmJson = (await prm.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(prmJson.resource).toContain("/mcp");
    expect(prmJson.authorization_servers.length).toBeGreaterThan(0);

    const asMeta = await SELF.fetch(
      "https://example.com/.well-known/oauth-authorization-server",
    );
    expect(asMeta.status).toBe(200);
    const asJson = (await asMeta.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
    };
    expect(asJson.authorization_endpoint).toContain("/oauth2/authorize");
    expect(asJson.token_endpoint).toContain("/oauth2/token");
  }, 15000);

  it("isolates notes per user and enforces admin-only list_company_members", async () => {
    // 1. Admin creates a note
    const created = await mcpCallWithToken(adminToken, 1, "tools/call", {
      name: "create_note",
      arguments: {
        accountName: "Karachi Foods",
        category: "pricing",
        content: "Private pricing note for Ali.",
      },
    });
    expect(created.status).toBe(200);
    const note = created.body.result?.structuredContent?.note as { id: string };
    expect(note.id).toBeTruthy();

    // 2. Member cannot read or list Admin's note
    const memberGet = await mcpCallWithToken(memberToken, 2, "tools/call", {
      name: "get_note",
      arguments: { id: note.id },
    });
    expect(memberGet.body.result?.isError).toBe(true);

    const memberList = await mcpCallWithToken(memberToken, 3, "tools/call", {
      name: "list_notes",
      arguments: {},
    });
    expect(memberList.body.result?.structuredContent?.count).toBe(0);

    // 3. Member gets 403-style error on admin-only list_company_members
    const memberMembers = await mcpCallWithToken(memberToken, 4, "tools/call", {
      name: "list_company_members",
      arguments: {},
    });
    expect(memberMembers.body.result?.isError).toBe(true);
    expect(memberMembers.body.result?.content?.[0]?.text).toContain("403");

    // 4. Admin can call list_company_members
    const adminMembers = await mcpCallWithToken(adminToken, 5, "tools/call", {
      name: "list_company_members",
      arguments: {},
    });
    expect(adminMembers.body.result?.isError).not.toBe(true);
    const members = adminMembers.body.result?.structuredContent?.members as unknown[];
    expect(members.length).toBe(2);
  });
});
