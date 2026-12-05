import { env } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import { cancelTask, getTask } from "../src/tasks";
import type { TenantContext } from "../src/tenant";
import { verifyTaskUpdateAuthority } from "../src/workflows";

describe("step-14-tasks", () => {
  const orgA = "org_tsk_a";
  const orgB = "org_tsk_b";
  const starterId = "u_tsk_starter";
  const otherUserId = "u_tsk_other";

  const tenantA: TenantContext = {
    userId: starterId,
    orgId: orgA,
    orgName: "Task Co A",
    role: "admin",
    tier: "shared",
    requestId: "req_tsk_1",
  };

  const tenantB: TenantContext = {
    userId: otherUserId,
    orgId: orgB,
    orgName: "Task Co B",
    role: "admin",
    tier: "shared",
    requestId: "req_tsk_2",
  };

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
      ).bind(starterId, "Starter A", "starter@tsk.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(otherUserId, "User B", "userb@tsk.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgA, "Task Co A", "tsk-a", now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgB, "Task Co B", "tsk-b", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_tsk_1", orgA, starterId, "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_tsk_2", orgB, otherUserId, "admin", now),
    ]);

    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.tenant_id', ${orgA}, true)`;
        await tx`
          INSERT INTO reports (
            org_id, report_id, year, start_date, end_date,
            created_by_user_id, status, task_status, current_step, progress, status_message
          )
          VALUES
            (${orgA}, 'TSK-2025-ISO1', 2025, '2025-01-01', '2025-12-31', ${starterId}, 'running', 'working', 'reading-orders', 40, 'Working'),
            (${orgA}, 'TSK-2025-REM1', 2025, '2024-01-01', '2025-12-31', ${starterId}, 'running', 'input_required', 'awaiting-confirmation', 15, 'Confirm large report'),
            (${orgA}, 'TSK-2025-OK1', 2025, '2024-01-01', '2025-12-31', ${starterId}, 'running', 'input_required', 'awaiting-confirmation', 15, 'Confirm large report')
          ON CONFLICT (org_id, report_id) DO NOTHING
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
      for (const orgId of [orgA, orgB]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
          await tx`DELETE FROM reports WHERE org_id = ${orgId}`;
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
  }, 30_000);

  it("refuses tasks/get and tasks/cancel for another company's taskId and cancels own task", async () => {
    await expect(getTask(env, tenantB, "TSK-2025-ISO1")).rejects.toThrow(
      /not found/i,
    );
    await expect(cancelTask(env, tenantB, "TSK-2025-ISO1")).rejects.toThrow(
      /not found/i,
    );

    const cancelled = await cancelTask(env, tenantA, "TSK-2025-ISO1");
    expect(cancelled.status).toBe("cancelled");
  }, 30_000);

  it("cancels task in input_required if the user was removed while waiting", async () => {
    // Remove starter from orgA while task waits in input_required
    await env.AUTH_DB.prepare(
      `DELETE FROM member WHERE organizationId = ? AND userId = ?`,
    )
      .bind(orgA, starterId)
      .run();

    const result = await verifyTaskUpdateAuthority(
      env,
      {
        envelope: { orgId: orgA, userId: starterId, requestId: "req_tsk_rem" },
        tier: "shared",
        reportId: "TSK-2025-REM1",
        year: 2025,
      },
      {
        orgId: orgA,
        userId: starterId,
        confirmed: true,
        respondedAt: new Date().toISOString(),
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/no longer a member/i);
    }

    const taskAfterRemoval = await getTask(env, tenantA, "TSK-2025-REM1");
    expect(taskAfterRemoval.status).toBe("cancelled");

    // Restore membership and verify valid confirmation resumes work
    await env.AUTH_DB.prepare(
      `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
    )
      .bind("mem_tsk_1_restored", orgA, starterId, "admin", Date.now())
      .run();

    const okRes = await verifyTaskUpdateAuthority(
      env,
      {
        envelope: { orgId: orgA, userId: starterId, requestId: "req_tsk_ok" },
        tier: "shared",
        reportId: "TSK-2025-OK1",
        year: 2025,
      },
      {
        orgId: orgA,
        userId: starterId,
        confirmed: true,
        respondedAt: new Date().toISOString(),
      },
    );
    expect(okRes.ok).toBe(true);

    const resumed = await getTask(env, tenantA, "TSK-2025-OK1");
    expect(resumed.status).toBe("working");
    expect(resumed.progress).toBe(25);
  }, 45_000);
});

