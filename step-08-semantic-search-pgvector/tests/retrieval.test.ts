import { env, SELF } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import { EMBEDDING_DIMS, embedTexts } from "../src/embed";
import { forTenant } from "../src/sales";
import {
  addPolicyDocument,
  findProducts,
  searchSalesPolicy,
} from "../src/retrieval";

describe("step-08-semantic-search-pgvector", () => {
  const orgA = "org_vec_alpha";
  const orgB = "org_vec_beta";

  beforeAll(async () => {
    const statements = migrationSql
      .split(/;\s*\n/)
      .map((s: string) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }
  });

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      for (const org of [orgA, orgB]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${org}, true)`;
          await tx`DELETE FROM policy_passages WHERE org_id = ${org}`;
          await tx`DELETE FROM policy_documents WHERE org_id = ${org}`;
          await tx`DELETE FROM order_items WHERE org_id = ${org}`;
          await tx`DELETE FROM orders WHERE org_id = ${org}`;
          await tx`DELETE FROM products WHERE org_id = ${org}`;
          await tx`DELETE FROM categories WHERE org_id = ${org}`;
          await tx`DELETE FROM customers WHERE org_id = ${org}`;
        });
      }
    } finally {
      await sql.end();
    }
  }, 30_000);

  it("embeds text into 1,024-dimensional unit vectors and rejects unauthenticated /mcp", async () => {
    const [vec] = await embedTexts(env, ["Can I give a 15% discount?"]);
    expect(vec).toHaveLength(EMBEDDING_DIMS);

    const res = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
  });

  it("cites matching policies, abstains on off-topic queries, and isolates vectors by org_id", async () => {
    const ctxA = { orgId: orgA, tier: "shared" as const };
    const ctxB = { orgId: orgB, tier: "shared" as const };

    // Seed Org A and add a custom Org-B-only secret policy
    await forTenant(env, ctxA, async (tx) => {
      const hit = await searchSalesPolicy(
        tx,
        env,
        orgA,
        "Can a new customer get a 15% introductory discount?",
        0.2,
      );
      expect(hit.abstained).toBe(false);
      expect(hit.passages.length).toBeGreaterThan(0);

      const offTopic = await searchSalesPolicy(
        tx,
        env,
        orgA,
        "What is the CEO favorite cricket team?",
        0.55,
      );
      expect(offTopic.abstained).toBe(true);
      expect(offTopic.passages).toHaveLength(0);

      const products = await findProducts(
        tx,
        env,
        orgA,
        "roasted coffee beans for cafes",
        3,
      );
      expect(products[0]?.product_id).toBe("PROD-06");
    });

    await forTenant(env, ctxB, async (tx) => {
      await addPolicyDocument(
        tx,
        env,
        orgB,
        "vip-secret",
        "VIP Secret Policy",
        "Org B exclusive rainbow-unicorn-discount-code is 99% off.",
      );
    });

    // Org A must NEVER see Org B's policy passage
    await forTenant(env, ctxA, async (tx) => {
      const cross = await searchSalesPolicy(
        tx,
        env,
        orgA,
        "rainbow-unicorn-discount-code",
        0.1,
      );
      const docIds = cross.passages.map(
        (p) => (p as { document_id: string }).document_id,
      );
      expect(docIds).not.toContain("vip-secret");
    });
  }, 90_000);
});
