import { env, SELF } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../../migrations/0001_init.sql?raw";
import { resolveTenantDatabase } from "../../src/sales";
import {
  createTenantEnvelope,
  tenantKey,
  tenantObjectName,
} from "../../src/tenant";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function callMcp(
  token: string,
  id: number,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ status: number; body: JsonRpcResponse }> {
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
    return { status: res.status, body: (await res.json()) as JsonRpcResponse };
  }
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((l) => l.startsWith("data: "));
  if (!dataLine) throw new Error(`Missing SSE data line: ${text}`);
  return {
    status: res.status,
    body: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
  };
}

describe("step-07-multi-tenancy cross-tenant isolation", () => {
  const sharedOrg = "org_shared_a";
  const entOrg = "org_ent_b";
  const adminToken = "tok-shared-admin";
  const memberToken = "tok-shared-member";
  const entToken = "tok-ent-admin";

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
      ).bind("u_admin_a", "Admin A", "admin@a.com", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("u_member_a", "Member A", "member@a.com", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("u_ent_b", "Enterprise B", "admin@b.com", 1, now, now),

      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(sharedOrg, "Shared Co A", "shared-co-a", now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(entOrg, "Enterprise Co B", "enterprise-co-b", now),

      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m_1", sharedOrg, "u_admin_a", "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m_2", sharedOrg, "u_member_a", "member", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m_3", entOrg, "u_ent_b", "admin", now),

      env.AUTH_DB.prepare(
        `INSERT INTO oauthClient (id, clientId, name, redirectUris, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("oc_1", "client_test", "Test", "[]", now, now),

      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_1", adminToken, "client_test", "u_admin_a", "openid", now, future),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_2", memberToken, "client_test", "u_member_a", "openid", now, future),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_3", entToken, "client_test", "u_ent_b", "openid", now, future),
    ]);

    // Mark org_ent_b as enterprise tier in SETTINGS_KV
    await env.SETTINGS_KV.put(`tenant:${entOrg}:tier`, "enterprise");
  });

  afterAll(async () => {
    for (const [url, org] of [
      [env.DATABASE_URL, sharedOrg],
      [env.ENTERPRISE_DATABASE_URL || env.DATABASE_URL, entOrg],
    ] as const) {
      if (!url) continue;
      const sql = postgres(url, { max: 1, prepare: false });
      try {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${org}, true)`;
          await tx`DELETE FROM company_settings WHERE org_id = ${org}`;
          await tx`DELETE FROM order_items WHERE org_id = ${org}`;
          await tx`DELETE FROM orders WHERE org_id = ${org}`;
          await tx`DELETE FROM products WHERE org_id = ${org}`;
          await tx`DELETE FROM categories WHERE org_id = ${org}`;
          await tx`DELETE FROM customers WHERE org_id = ${org}`;
        });
      } finally {
        await sql.end();
      }
    }
  }, 30_000);

  it("builds tenant-scoped KV keys, DO names, envelopes, and routes shared vs enterprise DBs", () => {
    const ctx = {
      userId: "u1",
      orgId: "org_123",
      orgName: "Demo",
      role: "admin",
      tier: "shared" as const,
      requestId: "req_1",
    };
    expect(tenantKey(ctx, "settings")).toBe("org:org_123:settings");
    expect(tenantObjectName(ctx, "counter")).toBe("org:org_123:counter");
    expect(createTenantEnvelope(ctx)).toEqual({
      orgId: "org_123",
      userId: "u1",
      requestId: "req_1",
    });

    expect(resolveTenantDatabase(env, { tier: "shared" }).dbBinding).toBe(
      "HYPERDRIVE",
    );
    expect(resolveTenantDatabase(env, { tier: "enterprise" }).dbBinding).toBe(
      "HYPERDRIVE_ENTERPRISE",
    );
  });

  it("enforces role permissions, cross-tenant isolation, and immediate revocation on removal", async () => {
    // 1. Member cannot update company settings (403 Forbidden)
    const memberUpdate = await callMcp(
      memberToken,
      1,
      "update_company_settings",
      { currency: "PKR" },
    );
    expect(memberUpdate.status).toBe(200);
    expect(memberUpdate.body.result?.isError).toBe(true);
    expect(memberUpdate.body.result?.content?.[0]?.text).toContain("403 Forbidden");

    // 2. Shared Admin updates settings -> cached in org:org_shared_a:settings
    const adminUpdate = await callMcp(adminToken, 2, "update_company_settings", {
      currency: "PKR",
      salesThreshold: 5000,
    });
    expect(adminUpdate.body.result?.isError).toBeFalsy();
    const sharedSettings = JSON.parse(
      adminUpdate.body.result?.content?.[0]?.text ?? "{}",
    ) as { currency: string; dbBinding: string };
    expect(sharedSettings.currency).toBe("PKR");
    expect(sharedSettings.dbBinding).toBe("HYPERDRIVE");

    // 3. Enterprise Admin reads settings -> routed to HYPERDRIVE_ENTERPRISE and still default USD
    const entGet = await callMcp(entToken, 3, "get_company_settings");
    const entSettings = JSON.parse(
      entGet.body.result?.content?.[0]?.text ?? "{}",
    ) as { currency: string; tier: string; dbBinding: string };
    expect(entSettings.currency).toBe("USD");
    expect(entSettings.tier).toBe("enterprise");
    expect(entSettings.dbBinding).toBe("HYPERDRIVE_ENTERPRISE");

    // 4. Shared Admin removes Member A -> Member A's next /mcp call is rejected with 403
    const removeRes = await callMcp(adminToken, 4, "remove_member", {
      userId: "u_member_a",
    });
    expect(removeRes.body.result?.isError).toBeFalsy();

    const afterRemoval = await callMcp(memberToken, 5, "list_my_companies");
    expect(afterRemoval.status).toBe(403);

    // 5. Guessed cross-tenant IDs and unauthorized company switching are blocked
    const guessedOrder = await callMcp(adminToken, 6, "list_orders", {
      customerId: "CUST-ENT-ONLY",
    });
    const guessedOrdersJson = JSON.parse(
      guessedOrder.body.result?.content?.[0]?.text ?? "{}",
    ) as { orders?: unknown[] };
    expect(guessedOrdersJson.orders ?? []).toHaveLength(0);

    // Attempting to point activeOrganizationId to Enterprise Co B without membership -> 403
    await env.AUTH_DB.prepare(
      `INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId, activeOrganizationId)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        "sess_unauth_switch",
        new Date(Date.now() + 3600_000).toISOString(),
        "tok_unauth_switch",
        new Date().toISOString(),
        new Date().toISOString(),
        "u_admin_a",
        entOrg,
      )
      .run();

    const unauthSwitch = await callMcp(adminToken, 7, "get_company_settings");
    expect(unauthSwitch.status).toBe(403);
  }, 90_000);
});

