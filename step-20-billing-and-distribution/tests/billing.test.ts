import { env } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCheckoutSession,
  getCompanyPlanRow,
  processStripeWebhook,
  signStripeWebhookPayload,
} from "../src/billing";
import { getCompanyBillingStub } from "../src/company-billing";
import { processImportMessage } from "../src/imports";
import { forTenant } from "../src/sales";
import type { TenantContext } from "../src/tenant";
import { verifyAndPublishReport } from "../src/workflows";

describe("step-20-billing-and-distribution", () => {
  const orgA = "org_bill_a";
  const orgB = "org_bill_b";
  const adminA = "usr_bill_admin_a";
  const memberB = "usr_bill_member_b";
  const baseUrl = "https://learn-mcp-step-20.aimal-khan.workers.dev";

  const tenantAdminA: TenantContext = {
    orgId: orgA,
    userId: adminA,
    orgName: "Billing Co A",
    role: "admin",
    tier: "shared",
    requestId: "req_bill_a",
  };
  const tenantMemberB: TenantContext = {
    orgId: orgB,
    userId: memberB,
    orgName: "Billing Co B",
    role: "member",
    tier: "shared",
    requestId: "req_bill_b",
  };

  beforeAll(async () => {
    const now = Date.now();
    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS organization (id TEXT PRIMARY KEY, name TEXT, slug TEXT, createdAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `CREATE TABLE IF NOT EXISTS member (id TEXT PRIMARY KEY, organizationId TEXT, userId TEXT, role TEXT, createdAt INTEGER)`,
      ),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgA, "Billing Co A", "bill-a", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgB, "Billing Co B", "bill-b", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_bill_a", orgA, adminA, "admin", now),
      env.AUTH_DB.prepare(
        `INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_bill_b", orgB, memberB, "member", now),
    ]);
  }, 60_000);

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      await sql`DELETE FROM stripe_webhook_events WHERE org_id IN (${orgA}, ${orgB}) OR event_id LIKE 'evt_test_bill_%'`;
      for (const orgId of [orgA, orgB]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
          await tx`DELETE FROM checkout_sessions WHERE org_id = ${orgId}`;
          await tx`DELETE FROM company_billing WHERE org_id = ${orgId}`;
          await tx`DELETE FROM reports WHERE org_id = ${orgId}`;
          await tx`DELETE FROM imports WHERE org_id = ${orgId}`;
        });
      }
    } finally {
      await sql.end();
    }
  }, 60_000);

  it("refuses upgrade_plan for non-admin members with 403", async () => {
    const res = await createCheckoutSession(env, tenantMemberB, "pro", baseUrl);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it("binds webhook to server-stored session org, deduplicates events, and ignores older out-of-order events", async () => {
    const session = await createCheckoutSession(env, tenantAdminA, "pro", baseUrl);
    expect(session.ok).toBe(true);
    if (!session.ok) return;

    const secret = env.STRIPE_WEBHOOK_SECRET || "";
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Metadata tries to spoof orgB, but session belongs to orgA
    const completedPayload = JSON.stringify({
      id: "evt_test_bill_1",
      type: "checkout.session.completed",
      created: nowSec,
      data: {
        object: {
          id: session.sessionId,
          customer: "cus_test_a",
          subscription: "sub_test_a",
          metadata: { orgId: orgB },
        },
      },
    });
    const sig1 = await signStripeWebhookPayload(completedPayload, secret, nowSec);
    const res1 = await processStripeWebhook(env, completedPayload, sig1);
    expect(res1.status).toBe(200);
    expect(res1.body.orgId).toBe(orgA);
    expect(res1.body.planId).toBe("pro");

    const planA = await getCompanyPlanRow(env, tenantAdminA);
    const planB = await getCompanyPlanRow(env, tenantMemberB);
    expect(planA.planId).toBe("pro");
    expect(planB.planId).toBe("free");

    // 2. Duplicate delivery of same event ID is ignored
    const dupRes = await processStripeWebhook(env, completedPayload, sig1);
    expect(dupRes.body.duplicate).toBe(true);

    // 3. Newer cancellation event (nowSec + 10), followed by older active event (nowSec + 5)
    const cancelPayload = JSON.stringify({
      id: "evt_test_bill_cancel",
      type: "customer.subscription.deleted",
      created: nowSec + 10,
      data: { object: { id: "sub_test_a", status: "canceled" } },
    });
    const sigCancel = await signStripeWebhookPayload(cancelPayload, secret, nowSec);
    const cancelRes = await processStripeWebhook(env, cancelPayload, sigCancel);
    expect(cancelRes.body.billingStatus).toBe("canceled");

    const olderPayload = JSON.stringify({
      id: "evt_test_bill_older",
      type: "customer.subscription.updated",
      created: nowSec + 5,
      data: { object: { id: "sub_test_a", status: "active" } },
    });
    const sigOlder = await signStripeWebhookPayload(olderPayload, secret, nowSec);
    const olderRes = await processStripeWebhook(env, olderPayload, sigOlder);
    expect(olderRes.body.staleIgnored).toBe(true);

    const finalPlanA = await getCompanyPlanRow(env, tenantAdminA);
    expect(finalPlanA.status).toBe("canceled");
    expect(finalPlanA.planId).toBe("free");
  }, 120_000);

  it("prevents 20 concurrent calls from exceeding the company monthly quota in CompanyBilling DO", async () => {
    const stub = getCompanyBillingStub(env, tenantMemberB);
    await stub.setUsageForTest(45);

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        stub.checkAndIncrementUsage("free", 50, 1),
      ),
    );
    const allowedCount = results.filter((r) => r.allowed).length;
    const deniedCount = results.filter((r) => !r.allowed).length;
    expect(allowedCount).toBe(5);
    expect(deniedCount).toBe(15);

    const snap = await stub.getUsage("free", 50);
    expect(snap.used).toBe(50);
  });

  it("stops queued imports and waiting workflow publishes when subscription is canceled", async () => {
    await forTenant(
      env,
      tenantAdminA,
      async (tx) => {
        await tx`
          INSERT INTO company_billing (org_id, plan_id, status)
          VALUES (${orgA}, 'free', 'canceled')
          ON CONFLICT (org_id) DO UPDATE SET status = 'canceled'
        `;
        await tx`
          INSERT INTO imports (org_id, import_id, created_by_user_id, total_rows, status)
          VALUES (${orgA}, 'IMP-CANCEL-1', ${adminA}, 1, 'queued')
          ON CONFLICT (org_id, import_id) DO NOTHING
        `;
        await tx`
          INSERT INTO reports (org_id, report_id, year, created_by_user_id, status, current_step)
          VALUES (${orgA}, 'RPT-CANCEL-1', 2025, ${adminA}, 'awaiting_approval', 'wait-for-manager-approval')
          ON CONFLICT (org_id, report_id) DO NOTHING
        `;
      },
      { seedIfEmpty: false },
    );

    const importRes = await processImportMessage(env, {
      envelope: { orgId: orgA, userId: adminA, requestId: "req_imp_cancel" },
      tier: "shared",
      importId: "IMP-CANCEL-1",
      rows: [{ rowNumber: 1, raw: "CUST-01,2026-12-01,paid,PROD-01,1" }],
    });
    expect(importRes.status).toBe("refused");

    const wfRes = await verifyAndPublishReport(
      env,
      {
        envelope: { orgId: orgA, userId: adminA, requestId: "req_wf_cancel" },
        tier: "shared",
        reportId: "RPT-CANCEL-1",
        year: 2025,
      },
      adminA,
    );
    expect(wfRes.status).toBe("refused");
  }, 120_000);
});

