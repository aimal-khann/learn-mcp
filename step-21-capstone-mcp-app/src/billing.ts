import postgres from "postgres";
import { getCompanyBillingStub } from "./company-billing";
import type { Env } from "./env";
import { forTenant, resolveTenantDatabase } from "./inventory";
import { isAdminRole } from "./security";
import type { TenantContext } from "./tenant";

export type PlanId = "free" | "pro" | "ultra";

export interface PlanDefinition {
  planId: PlanId;
  name: string;
  monthlyPriceCents: number;
  monthlyCallLimit: number;
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    planId: "free",
    name: "Free",
    monthlyPriceCents: 0,
    monthlyCallLimit: 50,
  },
  pro: {
    planId: "pro",
    name: "Pro",
    monthlyPriceCents: 2900,
    monthlyCallLimit: 1000,
  },
  ultra: {
    planId: "ultra",
    name: "Ultra",
    monthlyPriceCents: 9900,
    monthlyCallLimit: 5000,
  },
};

function isLiveStripeTestKey(key: string | undefined): boolean {
  return Boolean(
    key &&
      (key.startsWith("sk_test_") || key.startsWith("rk_test_")) &&
      key !== "sk_test_simulator_mode",
  );
}

export async function getCompanyPlanRow(
  env: Env,
  tenant: Pick<TenantContext, "orgId" | "tier">,
): Promise<{
  planId: PlanId;
  status: "active" | "past_due" | "canceled";
  monthlyCallLimit: number;
  monthlyPriceCents: number;
  lastEventCreatedAt: number;
}> {
  return forTenant(
    env,
    tenant,
    async (tx) => {
      await tx`
        INSERT INTO company_billing (org_id, plan_id, status)
        VALUES (${tenant.orgId}, 'free', 'active')
        ON CONFLICT (org_id) DO NOTHING
      `;
      const [row] = await tx<
        Array<{
          plan_id: PlanId;
          status: "active" | "past_due" | "canceled";
          last_event_created_at: number;
        }>
      >`
        SELECT plan_id, status, last_event_created_at::int AS last_event_created_at
        FROM company_billing
        WHERE org_id = ${tenant.orgId}
        LIMIT 1
      `;
      const planId: PlanId =
        row?.status === "canceled" ? "free" : (row?.plan_id ?? "free");
      const plan = PLANS[planId] ?? PLANS.free;
      return {
        planId,
        status: row?.status ?? "active",
        monthlyCallLimit: plan.monthlyCallLimit,
        monthlyPriceCents: plan.monthlyPriceCents,
        lastEventCreatedAt: Number(row?.last_event_created_at ?? 0),
      };
    },
    { seedIfEmpty: false },
  );
}

export async function getMyPlan(
  env: Env,
  tenant: TenantContext,
  baseUrl: string,
) {
  const planRow = await getCompanyPlanRow(env, tenant);
  const stub = getCompanyBillingStub(env, tenant);
  const usage = await stub.getUsage(planRow.planId, planRow.monthlyCallLimit);
  const planDef = PLANS[planRow.planId];

  return {
    company: tenant.orgName,
    orgId: tenant.orgId,
    planId: planRow.planId,
    planName: planDef.name,
    status: planRow.status,
    monthlyPriceUsd: planDef.monthlyPriceCents / 100,
    month: usage.month,
    usedCalls: usage.used,
    monthlyLimit: usage.monthlyLimit,
    remainingCalls: usage.remaining,
    upgradeOptions: [
      {
        planId: "pro",
        name: "Pro Plan",
        priceUsd: 29,
        monthlyLimit: 1000,
        note: "Call upgrade_plan with planId='pro' (admin/owner only)",
      },
      {
        planId: "ultra",
        name: "Ultra Plan",
        priceUsd: 99,
        monthlyLimit: 5000,
        note: "Call upgrade_plan with planId='ultra' (admin/owner only)",
      },
    ],
    billingPortalHint: `${baseUrl}/mcp`,
  };
}

export async function enforcePlanAndUsage(
  env: Env,
  tenant: TenantContext,
  toolName: string,
  baseUrl: string,
): Promise<
  | { allowed: true; used: number; limit: number }
  | { allowed: false; response: { isError: true; content: Array<{ type: "text"; text: string }> } }
> {
  // Always let users inspect their plan or start an upgrade even when over quota
  if (toolName === "get_my_plan" || toolName === "upgrade_plan") {
    return { allowed: true, used: 0, limit: 0 };
  }

  const planRow = await getCompanyPlanRow(env, tenant);
  const stub = getCompanyBillingStub(env, tenant);
  const weight = toolName === "generate_sales_report" || toolName === "bulk_import_orders" ? 5 : 1;
  const check = await stub.checkAndIncrementUsage(
    planRow.planId,
    planRow.monthlyCallLimit,
    weight,
  );

  if (!check.allowed) {
    return {
      allowed: false,
      response: {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                error: "Monthly plan usage limit reached.",
                planId: check.planId,
                used: check.used,
                limit: check.monthlyLimit,
                actionRequired:
                  "Ask a company admin to call upgrade_plan (which opens Stripe Checkout outside the chat) or call get_my_plan.",
                upgradeUrlHint: `${baseUrl}/test-checkout`,
              },
              null,
              2,
            ),
          },
        ],
      },
    };
  }

  return { allowed: true, used: check.used, limit: check.monthlyLimit };
}

export async function createCheckoutSession(
  env: Env,
  tenant: TenantContext,
  planId: "pro" | "ultra",
  baseUrl: string,
): Promise<
  | { ok: true; sessionId: string; checkoutUrl: string; mode: "stripe_test_api" | "test_simulator" }
  | { ok: false; status: 403; error: string }
> {
  if (!isAdminRole(tenant.role)) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden (403): only a company owner or admin can upgrade the billing plan.",
    };
  }

  const plan = PLANS[planId];
  let sessionId = `cs_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  let checkoutUrl = `${baseUrl}/test-checkout?session_id=${encodeURIComponent(sessionId)}&plan=${planId}`;
  let mode: "stripe_test_api" | "test_simulator" = "test_simulator";

  if (isLiveStripeTestKey(env.STRIPE_SECRET_KEY)) {
    const body = new URLSearchParams({
      mode: "subscription",
      success_url: `${baseUrl}/test-checkout?success=1&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/test-checkout?canceled=1`,
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(plan.monthlyPriceCents),
      "line_items[0][price_data][recurring][interval]": "month",
      "line_items[0][price_data][product_data][name]": `Stockroom MCP — ${plan.name} Plan`,
      "line_items[0][quantity]": "1",
    });

    const resp = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Stripe Checkout creation failed (${resp.status}): ${errText}`);
    }
    const session = (await resp.json()) as { id: string; url: string };
    sessionId = session.id;
    checkoutUrl = session.url;
    mode = "stripe_test_api";
  }

  await forTenant(
    env,
    tenant,
    async (tx) => {
      await tx`
        INSERT INTO checkout_sessions (org_id, session_id, plan_id, created_by_user_id, status)
        VALUES (${tenant.orgId}, ${sessionId}, ${planId}, ${tenant.userId}, 'open')
      `;
    },
    { seedIfEmpty: false },
  );

  return { ok: true, sessionId, checkoutUrl, mode };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signStripeWebhookPayload(
  rawBody: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestamp}.${rawBody}`),
    ),
  );
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${hex}`;
}

export async function verifyStripeWebhookSignature(
  rawBody: string,
  sigHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(",").map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith("t="));
  const v1Parts = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!tPart || v1Parts.length === 0) return false;
  const ts = Number(tPart.slice(2));
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    return false;
  }
  const expected = await signStripeWebhookPayload(rawBody, secret, ts);
  const expectedHex = expected.split("v1=")[1]!;
  return v1Parts.some((v1) => timingSafeHexEqual(v1, expectedHex));
}

export interface StripeWebhookEvent {
  id: string;
  type:
    | "checkout.session.completed"
    | "customer.subscription.updated"
    | "customer.subscription.deleted"
    | string;
  created: number;
  data: {
    object: {
      id?: string;
      customer?: string;
      subscription?: string;
      status?: string;
      metadata?: Record<string, string>;
    };
  };
}

export async function processStripeWebhook(
  env: Env,
  rawBody: string,
  sigHeader: string | null,
): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const secret = env.STRIPE_WEBHOOK_SECRET || "";
  const valid = await verifyStripeWebhookSignature(rawBody, sigHeader, secret);
  if (!valid) {
    return { status: 400, body: { error: "Invalid Stripe-Signature." } };
  }

  const event = JSON.parse(rawBody) as StripeWebhookEvent;
  const dbInfo = resolveTenantDatabase(env, { tier: "shared" });
  const sql = postgres(dbInfo.connectionString, { max: 1, prepare: false });

  try {
    // 1. Idempotency check: process each event ID once
    const inserted = await sql<Array<{ event_id: string }>>`
      INSERT INTO stripe_webhook_events (event_id, event_type, event_created_at)
      VALUES (${event.id}, ${event.type}, ${event.created})
      ON CONFLICT (event_id) DO NOTHING
      RETURNING event_id
    `;
    if (inserted.length === 0) {
      return { status: 200, body: { ok: true, duplicate: true, eventId: event.id } };
    }

    const obj = event.data.object;
    let targetOrgId: string | null = null;
    let newPlanId: PlanId | null = null;
    let newStatus: "active" | "past_due" | "canceled" = "active";

    if (event.type === "checkout.session.completed" && obj.id) {
      // Security: look up org_id ONLY from server-stored checkout_sessions, never from metadata
      const [sess] = await sql<Array<{ org_id: string; plan_id: PlanId }>>`
        SELECT org_id, plan_id
        FROM checkout_sessions
        WHERE session_id = ${obj.id}
        LIMIT 1
      `;
      if (sess) {
        targetOrgId = sess.org_id;
        newPlanId = sess.plan_id;
        newStatus = "active";
      }
    } else if (
      (event.type === "customer.subscription.updated" ||
        event.type === "customer.subscription.deleted") &&
      obj.id
    ) {
      const [bill] = await sql<Array<{ org_id: string; plan_id: PlanId }>>`
        SELECT org_id, plan_id
        FROM company_billing
        WHERE stripe_subscription_id = ${obj.id}
        LIMIT 1
      `;
      if (bill) {
        targetOrgId = bill.org_id;
        if (event.type === "customer.subscription.deleted" || obj.status === "canceled") {
          newPlanId = "free";
          newStatus = "canceled";
        } else {
          newPlanId = bill.plan_id;
          newStatus = obj.status === "past_due" ? "past_due" : "active";
        }
      }
    }

    if (!targetOrgId || !newPlanId) {
      return {
        status: 200,
        body: { ok: true, ignored: true, reason: "No matching server-recorded session/subscription." },
      };
    }

    // 2. Out-of-order guard: ignore events older than last_event_created_at
    let applied = false;
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${targetOrgId}, true)`;
      await tx`
        INSERT INTO company_billing (org_id, plan_id, status)
        VALUES (${targetOrgId}, 'free', 'active')
        ON CONFLICT (org_id) DO NOTHING
      `;
      const [updated] = await tx<Array<{ org_id: string }>>`
        UPDATE company_billing
        SET plan_id = ${newPlanId},
            status = ${newStatus},
            stripe_customer_id = COALESCE(${obj.customer ?? null}, stripe_customer_id),
            stripe_subscription_id = COALESCE(${obj.subscription ?? (event.type.startsWith("customer.subscription.") ? obj.id ?? null : null)}, stripe_subscription_id),
            last_event_created_at = ${event.created},
            updated_at = NOW()
        WHERE org_id = ${targetOrgId}
          AND last_event_created_at <= ${event.created}
        RETURNING org_id
      `;
      applied = updated !== undefined;

      if (applied && event.type === "checkout.session.completed" && obj.id) {
        await tx`
          UPDATE checkout_sessions
          SET status = 'completed'
          WHERE org_id = ${targetOrgId} AND session_id = ${obj.id}
        `;
      }
    });

    await sql`
      UPDATE stripe_webhook_events
      SET org_id = ${targetOrgId}
      WHERE event_id = ${event.id}
    `;

    return {
      status: 200,
      body: {
        ok: true,
        applied,
        staleIgnored: !applied,
        orgId: targetOrgId,
        planId: newPlanId,
        billingStatus: newStatus,
      },
    };
  } finally {
    await sql.end();
  }
}

