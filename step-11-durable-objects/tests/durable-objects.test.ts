import { env, SELF } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import { getUserStateName } from "../src/user-state";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function callTool(
  token: string,
  id: number,
  name: string,
  args: Record<string, unknown> = {},
): Promise<JsonRpcResponse> {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });

  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    return (await res.json()) as JsonRpcResponse;
  }
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((l) => l.startsWith("data: "));
  if (!dataLine) throw new Error(`Missing SSE data line: ${text}`);
  return JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse;
}

describe("step-11-durable-objects", () => {
  const orgId = "org_do_test";
  const userId = "u_do_test";
  const token = "tok-do-test";

  beforeAll(async () => {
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
      ).bind(userId, "DO Tester", "do@stockroom.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgId, "DO Demo Co", "do-demo-co", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_do", orgId, userId, "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthClient (id, clientId, name, redirectUris, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("oc_do", "client_do", "DO Client", "[]", now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_do", token, "client_do", userId, "openid", now, future),
    ]);
  });

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
        await tx`DELETE FROM order_items WHERE org_id = ${orgId}`;
        await tx`DELETE FROM orders WHERE org_id = ${orgId}`;
        await tx`DELETE FROM products WHERE org_id = ${orgId}`;
        await tx`DELETE FROM categories WHERE org_id = ${orgId}`;
        await tx`DELETE FROM customers WHERE org_id = ${orgId}`;
      });
    } finally {
      await sql.end();
    }
  }, 30_000);

  it("never shares a Durable Object across companies even for the same userId", () => {
    const a = getUserStateName({ orgId: "org_alpha", userId: "same_user" });
    const b = getUserStateName({ orgId: "org_beta", userId: "same_user" });
    expect(a).toBe("org:org_alpha:user:same_user");
    expect(b).toBe("org:org_beta:user:same_user");
    expect(a).not.toBe(b);
  });

  it("builds a draft order over multiple calls, submits to Neon, and enforces 20/min write rate limit", async () => {
    // 1. Multi-turn draft build
    const r1 = await callTool(token, 1, "add_to_draft", {
      customerId: "CUST-01",
      items: [{ productId: "PROD-01", quantity: 2 }],
    });
    expect(r1.result?.isError).toBeFalsy();

    const r2 = await callTool(token, 2, "add_to_draft", {
      items: [{ productId: "PROD-03", quantity: 1 }],
    });
    const draftData = JSON.parse(r2.result?.content?.[0]?.text ?? "{}") as {
      draft: { customerId: string; items: Array<{ productId: string; quantity: number }> };
    };
    expect(draftData.draft.customerId).toBe("CUST-01");
    expect(draftData.draft.items).toHaveLength(2);

    // 2. Submit draft -> writes to Neon and clears draft
    const sub = await callTool(token, 3, "submit_draft");
    expect(sub.result?.isError).toBeFalsy();
    const subData = JSON.parse(sub.result?.content?.[0]?.text ?? "{}") as {
      draftCleared: boolean;
      created: { orderId: string; totalAmount: number };
    };
    expect(subData.draftCleared).toBe(true);
    expect(subData.created.totalAmount).toBe(108);

    const afterView = await callTool(token, 4, "view_draft");
    const afterData = JSON.parse(afterView.result?.content?.[0]?.text ?? "{}") as {
      draft: unknown;
    };
    expect(afterData.draft).toBeNull();

    // 3. We already made 3 write calls (r1, r2, sub). Make 17 more to hit 20, then 21st must fail.
    for (let i = 0; i < 17; i++) {
      const ok = await callTool(token, 10 + i, "clear_draft");
      expect(ok.result?.isError).toBeFalsy();
    }
    const overLimit = await callTool(token, 99, "clear_draft");
    expect(overLimit.result?.isError).toBe(true);
    expect(overLimit.result?.content?.[0]?.text).toContain("Rate limit exceeded");
  }, 90_000);
});

