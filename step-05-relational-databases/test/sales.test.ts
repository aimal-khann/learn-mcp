import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import { BUSINESS_QUESTIONS, COMPARE_QUESTIONS } from "../src/sales";

describe("step-05-relational-databases", () => {
  beforeAll(async () => {
    const statements = migrationSql
      .split(/;\s*\n/)
      .map((s: string) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }
  });
  it("serves OAuth Protected Resource and Authorization Server metadata", async () => {
    const prmRes = await SELF.fetch(
      "https://example.com/.well-known/oauth-protected-resource",
    );
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(prm.resource).toBe("https://example.com/mcp");
    expect(prm.authorization_servers).toEqual(["https://example.com/api/auth"]);

    const asRes = await SELF.fetch(
      "https://example.com/.well-known/oauth-authorization-server",
    );
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
    };
    expect(asMeta.authorization_endpoint).toContain("/api/auth/oauth2/authorize");
    expect(asMeta.token_endpoint).toContain("/api/auth/oauth2/token");
    expect(asMeta.registration_endpoint).toContain("/api/auth/oauth2/register");
  });

  it("rejects unauthenticated /mcp requests with 401 and WWW-Authenticate challenge", async () => {
    const res = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    const wwwAuth = res.headers.get("www-authenticate");
    expect(wwwAuth).toContain("resource_metadata=");
    expect(wwwAuth).toContain("/.well-known/oauth-protected-resource");
  });

  it("defines all 10 named business questions and 3 design comparisons", () => {
    expect(BUSINESS_QUESTIONS).toHaveLength(10);
    expect(COMPARE_QUESTIONS).toEqual([
      "customer_cities",
      "revenue_by_product",
      "total_revenue",
    ]);
  });
});

