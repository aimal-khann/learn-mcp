import { env, SELF } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import { createOrder, forTenant, getSalesSummary, listOrders } from "../src/sales";

describe("step-06-neon-production", () => {
  const alphaOrg = "org_test_alpha";
  const betaOrg = "org_test_beta";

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
      for (const org of [alphaOrg, betaOrg]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${org}, true)`;
          await tx`DELETE FROM order_items WHERE org_id = ${org}`;
          await tx`DELETE FROM orders WHERE org_id = ${org}`;
          await tx`DELETE FROM products WHERE org_id = ${org}`;
          await tx`DELETE FROM categories WHERE org_id = ${org}`;
          await tx`DELETE FROM customers WHERE org_id = ${org}`;
        });
      }
    } finally {
      await sql.end({ timeout: 2 });
    }
  }, 30_000);

  it("serves OAuth discovery and rejects unauthenticated /mcp requests", async () => {
    const prmRes = await SELF.fetch(
      "https://example.com/.well-known/oauth-protected-resource",
    );
    expect(prmRes.status).toBe(200);

    const mcpRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(mcpRes.status).toBe(401);
  });

  it("fails closed when app.tenant_id is unset and enforces RLS across all 5 tables", async () => {
    await forTenant(env, alphaOrg, async (tx) => {
      const page = await listOrders(tx, alphaOrg, { limit: 3 });
      expect(page.orders.length).toBe(3);
      expect(page.hasMore).toBe(true);
    });

    await forTenant(env, betaOrg, async (tx) => {
      const created = await createOrder(tx, betaOrg, {
        customerId: "CUST-01",
        orderDate: "2026-01-15",
        items: [{ productId: "PROD-01", quantity: 2 }],
      });
      expect(created.totalAmount).toBe(96);
    });

    // Query without app.tenant_id set -> must return 0 rows on all 5 tables
    const rawSql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await rawSql.begin(async (tx) => {
        await tx`SET LOCAL ROLE stockroom_app`;
        for (const table of [
          "customers",
          "categories",
          "products",
          "orders",
          "order_items",
        ]) {
          const rows = await tx.unsafe(
            `SELECT COUNT(*)::int AS c FROM ${table}`,
          );
          expect(rows[0]?.c).toBe(0);
        }
      });
    } finally {
      await rawSql.end({ timeout: 2 });
    }

    // Inside alphaOrg transaction, reading or writing betaOrg must fail/return 0
    await forTenant(env, alphaOrg, async (tx) => {
      const crossRead = await tx`
        SELECT COUNT(*)::int AS c FROM orders WHERE org_id = ${betaOrg}
      `;
      expect(crossRead[0]?.c).toBe(0);

      await expect(
        tx.savepoint((sp) => sp`
          INSERT INTO customers (org_id, customer_id, name, email, city)
          VALUES (${betaOrg}, 'CUST-X', 'Evil', 'evil@x.com', 'Lahore')
        `),
      ).rejects.toThrow(/row-level security/);
    });
  }, 90_000);

  it("enforces data-matrix isolation across listOrders, getSalesSummary, and createOrder", async () => {
    let betaOrderId = "";
    await forTenant(env, betaOrg, async (tx) => {
      const created = await createOrder(tx, betaOrg, {
        customerId: "CUST-01",
        orderDate: "2026-02-01",
        items: [{ productId: "PROD-02", quantity: 1 }],
      });
      betaOrderId = created.orderId;
    });

    await forTenant(env, alphaOrg, async (tx) => {
      const alphaOrders = await listOrders(tx, alphaOrg, { limit: 25 });
      expect(alphaOrders.orders.some((o) => o.order_id === betaOrderId)).toBe(false);

      const summary = await getSalesSummary(tx, alphaOrg, "customer");
      expect(Array.isArray(summary)).toBe(true);
    });
  }, 90_000);
});
