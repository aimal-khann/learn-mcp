import { describe, expect, it } from "vitest";
import { PLANS, signStripeWebhookPayload } from "../src/billing";
import {
  checkToolAuthorization,
  isAdminRole,
  requireDestructiveConfirmation,
  sanitizeErrorForClient,
  TOOL_REQUIRED_SCOPES,
  wrapUntrustedData,
} from "../src/security";
import {
  createTenantEnvelope,
  tenantKey,
  tenantObjectName,
} from "../src/tenant";

describe("Step 21 pure unit tests (no database required)", () => {
  it("enforces admin role and per-tool scopes across all 16 tools", () => {
    expect(Object.keys(TOOL_REQUIRED_SCOPES)).toHaveLength(16);
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("owner")).toBe(true);
    expect(isAdminRole("member")).toBe(false);

    const memberCtx = {
      userId: "u1",
      orgId: "org-1",
      orgName: "Org 1",
      role: "member",
      tier: "shared" as const,
      requestId: "req-1",
      scopes: ["openid", "profile"],
    };
    expect(checkToolAuthorization(memberCtx, "list_inventory").ok).toBe(true);
    expect(checkToolAuthorization(memberCtx, "receive_purchase_order").ok).toBe(false);
    expect(checkToolAuthorization(memberCtx, "upgrade_plan").ok).toBe(false);

    const readOnlyTokenCtx = { ...memberCtx, scopes: ["read:inventory"] };
    expect(checkToolAuthorization(readOnlyTokenCtx, "list_inventory").ok).toBe(true);
    expect(checkToolAuthorization(readOnlyTokenCtx, "create_purchase_order").ok).toBe(false);
  });

  it("wraps untrusted data and redacts secrets from client error messages", () => {
    const wrapped = wrapUntrustedData("supplier_terms", "Net 30 terms");
    expect(wrapped).toContain('<untrusted_data source="supplier_terms">');
    expect(wrapped).toContain("</untrusted_data>");

    const err = new Error(
      "Failed connecting to postgresql://user:secretpass@ep-host/neondb with rk_test_1234567890",
    );
    const safe = sanitizeErrorForClient(err);
    expect(safe).not.toContain("secretpass");
    expect(safe).not.toContain("rk_test_1234567890");
  });

  it("seals and verifies destructive confirmation requestState per org and user", async () => {
    const env = {
      ELICITATION_HMAC_SECRET: "unit-test-hmac-secret-at-least-32-chars",
      BETTER_AUTH_SECRET: "unit-test-auth-secret-at-least-32-chars",
    };
    const tenantA = { orgId: "org-a", userId: "user-a" };
    const tenantB = { orgId: "org-b", userId: "user-a" };

    const step1 = await requireDestructiveConfirmation(env, tenantA, {
      toolName: "clear_po_draft",
      args: { action: "clear_po_draft" },
      requiredPhrase: "CLEAR DRAFT",
      summary: "Clear active draft.",
    });
    expect(step1.confirmed).toBe(false);
    const payload1 = JSON.parse(
      (step1.response.content[0] as { text: string }).text,
    ) as { elicitation: { requestState: string } };

    // Cross-org replay must fail
    const crossOrg = await requireDestructiveConfirmation(env, tenantB, {
      toolName: "clear_po_draft",
      args: { action: "clear_po_draft" },
      requiredPhrase: "CLEAR DRAFT",
      summary: "Clear active draft.",
      confirmationToken: payload1.elicitation.requestState,
      confirmationText: "CLEAR DRAFT",
    });
    expect(crossOrg.confirmed).toBe(false);

    // Valid org + phrase succeeds
    const valid = await requireDestructiveConfirmation(env, tenantA, {
      toolName: "clear_po_draft",
      args: { action: "clear_po_draft" },
      requiredPhrase: "CLEAR DRAFT",
      summary: "Clear active draft.",
      confirmationToken: payload1.elicitation.requestState,
      confirmationText: "CLEAR DRAFT",
    });
    expect(valid.confirmed).toBe(true);
  });

  it("builds tenant-scoped keys, DO names, envelopes, and Stripe plan metadata", async () => {
    const ctx = {
      orgId: "org-123",
      userId: "user-456",
      requestId: "req-789",
    };
    expect(tenantKey(ctx, "settings")).toBe("org:org-123:settings");
    expect(tenantObjectName(ctx, "user:user-456")).toBe(
      "org:org-123:user:user-456",
    );
    expect(createTenantEnvelope(ctx)).toEqual(ctx);

    expect(PLANS.free.monthlyCallLimit).toBe(50);
    expect(PLANS.pro.monthlyPriceCents).toBe(2900);
    expect(PLANS.pro.monthlyCallLimit).toBe(1000);
    expect(PLANS.ultra.monthlyPriceCents).toBe(9900);
    expect(PLANS.ultra.monthlyCallLimit).toBe(5000);

    const sig = await signStripeWebhookPayload('{"id":"evt_1"}', "whsec_test");
    expect(sig).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
  });
});

