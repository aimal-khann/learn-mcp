import { env } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import { processImportMessage } from "../src/imports";

describe("step-12-queues", () => {
  const orgId = "org_q_test";
  const userId = "u_q_test";

  beforeAll(async () => {
    const statements = migrationSql
      .split(/;\s*\n/)
      .map((s: string) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }

    const now = Date.now();
    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(userId, "Queue Tester", "q@stockroom.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgId, "Queue Demo Co", "queue-demo", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_q", orgId, userId, "admin", now),
    ]);

    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
        await tx`
          INSERT INTO imports (org_id, import_id, created_by_user_id, status, total_rows)
          VALUES (${orgId}, 'IMP-TEST1', ${userId}, 'queued', 2),
                 (${orgId}, 'IMP-TEST2', ${userId}, 'queued', 1)
          ON CONFLICT (org_id, import_id) DO NOTHING
        `;
      });
    } finally {
      await sql.end();
    }
  }, 30_000);

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
        await tx`DELETE FROM import_row_errors WHERE org_id = ${orgId}`;
        await tx`DELETE FROM imports WHERE org_id = ${orgId}`;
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

  it("processes valid & invalid CSV rows idempotently and refuses batches if user is removed mid-import", async () => {
    const msg = {
      envelope: { orgId, userId, requestId: "req_1" },
      tier: "shared" as const,
      importId: "IMP-TEST1",
      rows: [
        { rowNumber: 1, raw: "CUST-01,2026-02-01,paid,PROD-01,3" },
        { rowNumber: 2, raw: "CUST-999,2026-02-01,paid,PROD-01,1" },
      ],
    };

    const first = await processImportMessage(env, msg);
    expect(first).toEqual({ status: "processed", done: 1, failed: 1 });

    // Re-deliver same message (at-least-once retry) -> must be idempotent (0 new inserts)
    const retry = await processImportMessage(env, msg);
    expect(retry).toEqual({ status: "processed", done: 0, failed: 0 });

    // Remove user mid-import -> next import batch must be refused
    await env.AUTH_DB.prepare(
      `DELETE FROM member WHERE organizationId = ? AND userId = ?`,
    )
      .bind(orgId, userId)
      .run();

    const refused = await processImportMessage(env, {
      envelope: { orgId, userId, requestId: "req_2" },
      tier: "shared",
      importId: "IMP-TEST2",
      rows: [{ rowNumber: 1, raw: "CUST-01,2026-02-02,paid,PROD-01,1" }],
    });
    expect(refused.status).toBe("refused");
  }, 90_000);
});

