import { env, SELF } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

async function callMcp(
  token: string,
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<{ status: number; body: JsonRpcResponse; cacheControl: string | null }> {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

  const cacheControl = res.headers.get("cache-control");
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    return {
      status: res.status,
      body: (await res.json()) as JsonRpcResponse,
      cacheControl,
    };
  }
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((l) => l.startsWith("data: "));
  if (!dataLine) throw new Error(`Missing SSE data line: ${text}`);
  return {
    status: res.status,
    body: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
    cacheControl,
  };
}

describe("step-10-skills-over-mcp", () => {
  const orgA = "org_skill_a";
  const orgB = "org_skill_b";
  const adminAToken = "tok-skill-admin-a";
  const memberAToken = "tok-skill-member-a";
  const adminBToken = "tok-skill-admin-b";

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
      ).bind("u_sa", "Admin A", "a@skill.com", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("u_sm", "Member A", "m@skill.com", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("u_sb", "Admin B", "b@skill.com", 1, now, now),

      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgA, "Alpha Foods", "alpha-foods", now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgB, "Beta Retailers", "beta-retailers", now),

      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("ms_1", orgA, "u_sa", "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("ms_2", orgA, "u_sm", "member", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("ms_3", orgB, "u_sb", "admin", now),

      env.AUTH_DB.prepare(
        `INSERT INTO oauthClient (id, clientId, name, redirectUris, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("oc_s", "client_s", "Skill Client", "[]", now, now),

      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_s1", adminAToken, "client_s", "u_sa", "openid", now, future),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_s2", memberAToken, "client_s", "u_sm", "openid", now, future),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_s3", adminBToken, "client_s", "u_sb", "openid", now, future),
    ]);
  });

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      for (const org of [orgA, orgB]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${org}, true)`;
          await tx`DELETE FROM company_playbooks WHERE org_id = ${org}`;
        });
      }
    } finally {
      await sql.end();
    }
  }, 30_000);

  it("serves shared + per-company skills with private cacheScope, blocks member updates, and isolates tenants", async () => {
    // 1. Admin A updates Alpha Foods playbook
    const updateRes = await callMcp(adminAToken, 1, "tools/call", {
      name: "update_company_playbook",
      arguments: {
        monthlyTarget: 9900,
        focusProductTerms: "Alpha Secret Saffron",
        signoffSteps: "VP Alpha signs >$999",
      },
    });
    expect(updateRes.body.result?.isError).toBeFalsy();

    // 2. Member A cannot call update_company_playbook (403 Forbidden)
    const memberUpdate = await callMcp(memberAToken, 2, "tools/call", {
      name: "update_company_playbook",
      arguments: { monthlyTarget: 1 },
    });
    expect(memberUpdate.body.result?.isError).toBe(true);
    expect(
      (memberUpdate.body.result?.content as Array<{ text?: string }>)?.[0]?.text,
    ).toContain("403 Forbidden");

    // 3. Admin A lists & gets skills -> sees bumped version 1.0.2 + Alpha Secret Saffron
    const listA = await callMcp(adminAToken, 3, "skills/list");
    expect(listA.cacheControl).toContain("private");
    expect(listA.body.result?.cacheScope).toBe("private");

    const getA = await callMcp(adminAToken, 4, "skills/get", {
      name: "company-playbook",
    });
    const skillA = getA.body.result?.skill as {
      version: string;
      content: string;
      cacheScope: string;
    };
    expect(skillA.cacheScope).toBe("private");
    expect(skillA.version).toBe("1.0.2");
    expect(skillA.content).toContain("Alpha Secret Saffron");

    // 4. Admin B reads company-playbook via skills/get and resources/read -> never sees Alpha's data
    const getB = await callMcp(adminBToken, 5, "skills/get", {
      name: "company-playbook",
    });
    const skillB = getB.body.result?.skill as { content: string };
    expect(skillB.content).toContain("Beta Retailers");
    expect(skillB.content).not.toContain("Alpha Secret Saffron");

    const readB = await callMcp(adminBToken, 6, "resources/read", {
      uri: "skill://stockroom/company-playbook/SKILL.md",
    });
    const readTextB =
      ((readB.body.result?.contents as Array<{ text?: string }>)?.[0]?.text) ?? "";
    expect(readTextB).not.toContain("Alpha Secret Saffron");
  }, 90_000);
});

