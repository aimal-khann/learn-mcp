import { env } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import type { TenantContext } from "../src/tenant";
import {
  approveReport,
  computeSalesSummary,
  fetchOrderLinesPage,
  getReportStatus,
  verifyAndPublishReport,
} from "../src/workflows";

describe("step-13-cloudflare-workflows", () => {
  const orgA = "org_wf_a";
  const orgB = "org_wf_b";
  const starterId = "u_wf_starter";
  const adminId = "u_wf_admin";
  const otherAdminId = "u_wf_other_admin";

  const tenantAStarter: TenantContext = {
    userId: starterId,
    orgId: orgA,
    orgName: "Workflow Co A",
    role: "member",
    tier: "shared",
    requestId: "req_wf_1",
  };

  const tenantBAdmin: TenantContext = {
    userId: otherAdminId,
    orgId: orgB,
    orgName: "Workflow Co B",
    role: "admin",
    tier: "shared",
    requestId: "req_wf_2",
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
      ).bind(starterId, "Starter", "starter@wf.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(adminId, "Admin A", "admin@wf.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(otherAdminId, "Admin B", "adminb@wf.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgA, "Workflow Co A", "wf-a", now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgB, "Workflow Co B", "wf-b", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_wf_1", orgA, starterId, "member", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_wf_2", orgA, adminId, "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_wf_3", orgB, otherAdminId, "admin", now),
    ]);

    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.tenant_id', ${orgA}, true)`;
        await tx`
          INSERT INTO reports (org_id, report_id, year, created_by_user_id, status, current_step)
          VALUES
            (${orgA}, 'RPT-2026-ISO1', 2026, ${starterId}, 'awaiting_approval', 'awaiting-approval'),
            (${orgA}, 'RPT-2026-DEMOTE1', 2026, ${starterId}, 'awaiting_approval', 'awaiting-approval'),
            (${orgA}, 'RPT-2026-PUB1', 2026, ${starterId}, 'awaiting_approval', 'awaiting-approval')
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

  it("enforces tenant isolation on get_report_status and approve_report", async () => {
    await expect(
      getReportStatus(env, tenantBAdmin, "RPT-2026-ISO1"),
    ).rejects.toThrow(/not found/i);

    await expect(
      approveReport(env, tenantBAdmin, "RPT-2026-ISO1"),
    ).rejects.toThrow(/not found/i);

    await expect(
      approveReport(env, tenantAStarter, "RPT-2026-ISO1"),
    ).rejects.toThrow(/admin|owner/i);
  }, 30_000);

  it("refuses to publish if the approver is demoted between approval and publish", async () => {
    await env.AUTH_DB.prepare(
      `UPDATE member SET role = 'member' WHERE organizationId = ? AND userId = ?`,
    )
      .bind(orgA, adminId)
      .run();

    const refused = await verifyAndPublishReport(
      env,
      {
        envelope: { orgId: orgA, userId: starterId, requestId: "req_wf_demote" },
        tier: "shared",
        reportId: "RPT-2026-DEMOTE1",
        year: 2026,
      },
      adminId,
    );

    expect(refused.status).toBe("refused");
    expect(refused.reason).toMatch(/no longer an admin/i);

    const statusAfterDemote = await getReportStatus(
      env,
      tenantAStarter,
      "RPT-2026-DEMOTE1",
    );
    expect(statusAfterDemote.status).toBe("refused");
    expect(statusAfterDemote.publishedAt).toBeNull();

    // Restore admin role and verify valid publish succeeds
    await env.AUTH_DB.prepare(
      `UPDATE member SET role = 'admin' WHERE organizationId = ? AND userId = ?`,
    )
      .bind(orgA, adminId)
      .run();

    const published = await verifyAndPublishReport(
      env,
      {
        envelope: { orgId: orgA, userId: starterId, requestId: "req_wf_pub" },
        tier: "shared",
        reportId: "RPT-2026-PUB1",
        year: 2026,
      },
      adminId,
    );

    expect(published.status).toBe("published");
    const statusAfterPub = await getReportStatus(
      env,
      tenantAStarter,
      "RPT-2026-PUB1",
    );
    expect(statusAfterPub.status).toBe("published");
    expect(statusAfterPub.approvedByUserId).toBe(adminId);
    expect(statusAfterPub.publishedAt).not.toBeNull();
  }, 60_000);

  it("reads 2025 order lines in pages and computes report summary", async () => {
    const lines = await fetchOrderLinesPage(env, orgA, "shared", 2025, 0);
    expect(lines.length).toBeGreaterThan(0);
    const summary = computeSalesSummary(2025, lines);
    expect(summary.year).toBe(2025);
    expect(summary.orderCount).toBeGreaterThan(0);
    expect(summary.totalRevenue).toBeGreaterThan(0);
    expect(summary.byProduct.length).toBeGreaterThan(0);
    expect(summary.byCustomer.length).toBeGreaterThan(0);
  }, 30_000);
});

