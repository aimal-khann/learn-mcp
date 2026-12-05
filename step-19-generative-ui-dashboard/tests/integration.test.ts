import { SELF, env } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

async function mcpRpc(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
) {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await res.text();
  if (text.startsWith("event:") || text.includes("\ndata: ")) {
    const dataLine = text
      .split(/\r?\n/)
      .find((l) => l.startsWith("data: "));
    return {
      status: res.status,
      body: dataLine ? JSON.parse(dataLine.slice(6)) : null,
    };
  }
  return { status: res.status, body: JSON.parse(text) };
}

describe("step-17-integration", () => {
  const orgA = "org_int_a";
  const orgB = "org_int_b";
  const userA = "usr_int_a";
  const userB = "usr_int_b";
  const issuer = env.BETTER_AUTH_URL || "https://example.com";

  let tokenA = "";
  let tokenB = "";

  beforeAll(async () => {
    const now = Date.now();
    const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    const publicJwk = await exportJWK(pair.publicKey);
    const kid = "int-test-key-1";

    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS user (id TEXT PRIMARY KEY, name TEXT, email TEXT, emailVerified INTEGER, createdAt INTEGER, updatedAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS organization (id TEXT PRIMARY KEY, name TEXT, slug TEXT, createdAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS member (id TEXT PRIMARY KEY, organizationId TEXT, userId TEXT, role TEXT, createdAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, userId TEXT, activeOrganizationId TEXT, updatedAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS jwks (id TEXT PRIMARY KEY, publicKey TEXT, privateKey TEXT, alg TEXT, crv TEXT, createdAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS oauthAccessToken (id TEXT PRIMARY KEY, token TEXT UNIQUE, clientId TEXT, sessionId TEXT, userId TEXT, referenceId TEXT, authorizationCodeId TEXT, resources TEXT, requestedUserInfoClaims TEXT, refreshId TEXT, expiresAt INTEGER, createdAt INTEGER, revoked INTEGER, confirmation TEXT, scopes TEXT)`,
      ),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO jwks (id, publicKey, privateKey, alg, crv, createdAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(kid, JSON.stringify({ ...publicJwk, kid }), "unused", "EdDSA", "Ed25519", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgA, "Integration Co A", "int-a", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgB, "Integration Co B", "int-b", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_int_a", orgA, userA, "admin", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_int_b", orgB, userB, "member", now),
    ]);

    tokenA = await new SignJWT({ sub: userA, scope: "openid profile email" })
      .setProtectedHeader({ alg: "EdDSA", kid })
      .setIssuer(issuer)
      .setAudience(`${issuer}/mcp`)
      .setExpirationTime("10m")
      .sign(pair.privateKey);

    tokenB = await new SignJWT({ sub: userB, scope: "openid profile email" })
      .setProtectedHeader({ alg: "EdDSA", kid })
      .setIssuer(issuer)
      .setAudience(`${issuer}/mcp`)
      .setExpirationTime("10m")
      .sign(pair.privateKey);
  }, 60_000);

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      for (const orgId of [orgA, orgB]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
          await tx`DELETE FROM audit_logs WHERE org_id = ${orgId}`;
          await tx`DELETE FROM order_items WHERE org_id = ${orgId}`;
          await tx`DELETE FROM orders WHERE org_id = ${orgId}`;
          await tx`DELETE FROM products WHERE org_id = ${orgId}`;
          await tx`DELETE FROM categories WHERE org_id = ${orgId}`;
          await tx`DELETE FROM customers WHERE org_id = ${orgId}`;
        });
      }
    } finally {
      await sql.end();
    }
  }, 60_000);

  it("rejects unauthenticated /mcp calls with 401 and lists tools when authenticated", async () => {
    const unauth = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(unauth.status).toBe(401);

    const listed = await mcpRpc(tokenA, "tools/list", {});
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    const tools = (listed.body?.result?.tools ?? []) as Array<{ name: string }>;
    expect(tools.some((t) => t.name === "list_orders")).toBe(true);
    expect(tools.some((t) => t.name === "subscribe_events")).toBe(true);
    expect(tools.some((t) => t.name === "clear_draft")).toBe(true);
  }, 60_000);

  it("isolates MCP tools/call results strictly per signed-in company", async () => {
    const compA = await mcpRpc(tokenA, "tools/call", {
      name: "list_my_companies",
      arguments: {},
    });
    expect(compA.status).toBe(200);
    expect(compA.body?.result?.content?.[0]?.text).toContain(orgA);
    expect(compA.body?.result?.content?.[0]?.text).not.toContain(orgB);

    const compB = await mcpRpc(tokenB, "tools/call", {
      name: "list_my_companies",
      arguments: {},
    });
    expect(compB.status).toBe(200);
    expect(compB.body?.result?.content?.[0]?.text).toContain(orgB);
    expect(compB.body?.result?.content?.[0]?.text).not.toContain(orgA);

    // Member in Company B cannot call admin-only update_company_settings
    const denied = await mcpRpc(tokenB, "tools/call", {
      name: "update_company_settings",
      arguments: { salesThreshold: 9999 },
    });
    expect(denied.status).toBe(200);
    expect(denied.body?.result?.isError).toBe(true);
  }, 90_000);
});
