import { env, SELF } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { signStripeWebhookPayload } from "../src/billing";

let privateKey: CryptoKey;
const KEY_ID = "test-kid-step21";
const ISSUER = "https://example.com";

async function signTestJwt(opts: {
  sub: string;
  aud?: string;
  scope?: string;
}) {
  return new SignJWT({
    scope: opts.scope ?? "openid profile email",
  })
    .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
    .setIssuer(ISSUER)
    .setAudience(opts.aud ?? `${ISSUER}/mcp`)
    .setSubject(opts.sub)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
}

async function mcpCall(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
) {
  const res = await SELF.fetch(`${ISSUER}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    }),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> | null = null;
  if (text.startsWith("event:") || text.includes("\ndata:")) {
    const dataLine = text
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));
    if (dataLine) {
      parsed = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
    }
  } else if (text.trim()) {
    parsed = JSON.parse(text) as Record<string, unknown>;
  }
  return { status: res.status, headers: res.headers, body: parsed, raw: text };
}

beforeAll(async () => {
  const kp = await generateKeyPair("RS256");
  privateKey = kp.privateKey;
  const pubJwk = await exportJWK(kp.publicKey);
  pubJwk.kid = KEY_ID;
  pubJwk.alg = "RS256";
  pubJwk.use = "sig";

  const stmts = [
    `CREATE TABLE IF NOT EXISTS user (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS session (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      activeOrganizationId TEXT,
      expiresAt TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      createdAt TEXT NOT NULL DEFAULT '',
      updatedAt TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS organization (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      createdAt TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS member (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      userId TEXT NOT NULL,
      role TEXT NOT NULL,
      createdAt TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS jwks (
      id TEXT PRIMARY KEY,
      publicKey TEXT NOT NULL,
      privateKey TEXT,
      alg TEXT,
      crv TEXT,
      createdAt TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS oauthAccessToken (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      userId TEXT NOT NULL,
      scopes TEXT,
      expiresAt TEXT NOT NULL
    )`,
  ];

  for (const sql of stmts) {
    await env.AUTH_DB.prepare(sql).run();
  }

  const now = new Date().toISOString();
  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO jwks (id, publicKey, alg, createdAt) VALUES (?, ?, ?, ?)`,
  )
    .bind(KEY_ID, JSON.stringify(pubJwk), "RS256", now)
    .run();

  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
  )
    .bind("user-alpha", "Alice Alpha", "alice@alpha.test", now, now)
    .run();
  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
  )
    .bind("user-beta", "Bob Beta", "bob@beta.test", now, now)
    .run();

  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
  )
    .bind("org-alpha-21", "Alpha Stockroom", "alpha-stockroom", now)
    .run();
  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
  )
    .bind("org-beta-21", "Beta Warehouse", "beta-warehouse", now)
    .run();

  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind("mem-alpha", "org-alpha-21", "user-alpha", "admin", now)
    .run();
  await env.AUTH_DB.prepare(
    `INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind("mem-beta", "org-beta-21", "user-beta", "member", now)
    .run();
});

describe("Step 21 Stockroom Inventory Capstone", () => {
  it("exposes healthz and OAuth protected resource metadata", async () => {
    const healthRes = await SELF.fetch(`${ISSUER}/healthz`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; step: string };
    expect(health.ok).toBe(true);
    expect(health.step).toBe("21-capstone-mcp-app");

    const prmRes = await SELF.fetch(
      `${ISSUER}/.well-known/oauth-protected-resource`,
    );
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as { resource: string };
    expect(prm.resource).toBe(`${ISSUER}/mcp`);
  });

  it("rejects unauthenticated and wrong-audience JWT requests with 401", async () => {
    const unauth = await SELF.fetch(`${ISSUER}/mcp`, { method: "POST" });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("www-authenticate")).toContain("Bearer");

    const wrongAudToken = await signTestJwt({
      sub: "user-alpha",
      aud: "https://wrong-service.example/mcp",
    });
    const wrongAudRes = await mcpCall(wrongAudToken, "tools/list");
    expect(wrongAudRes.status).toBe(401);
  });

  it("registers all 16 inventory, PO, draft, retrieval, org, and billing tools", async () => {
    const token = await signTestJwt({ sub: "user-alpha" });
    const res = await mcpCall(token, "tools/list");
    expect(res.status).toBe(200);
    const result = res.body?.result as { tools: Array<{ name: string }> };
    const names = result.tools.map((t) => t.name);
    expect(names).toHaveLength(16);
    expect(names).toContain("list_inventory");
    expect(names).toContain("get_inventory_kpis");
    expect(names).toContain("open_reorder_form");
    expect(names).toContain("create_purchase_order");
    expect(names).toContain("receive_purchase_order");
    expect(names).toContain("search_supplier_terms");
    expect(names).toContain("add_to_po_draft");
    expect(names).toContain("upgrade_plan");
  });

  it("enforces cross-tenant isolation and negative-stock guards", async () => {
    const alphaToken = await signTestJwt({ sub: "user-alpha" });
    const betaToken = await signTestJwt({ sub: "user-beta" });

    // Alpha creates a custom PO
    const createPoRes = await mcpCall(alphaToken, "tools/call", {
      name: "create_purchase_order",
      arguments: {
        supplierId: "SUP-01",
        notes: "Alpha-only urgent restock",
        items: [{ sku: "SKU-101", quantity: 5 }],
      },
    });
    expect(createPoRes.status).toBe(200);
    const poResult = createPoRes.body?.result as {
      isError?: boolean;
      structuredContent?: { poId: string };
    };
    expect(poResult.isError).toBeFalsy();
    const alphaPoId = poResult.structuredContent?.poId;
    expect(alphaPoId).toBeTruthy();

    // Beta cannot read Alpha's PO (RLS + org_id filter)
    const betaReadRes = await mcpCall(betaToken, "tools/call", {
      name: "get_purchase_order",
      arguments: { poId: alphaPoId },
    });
    const betaRead = betaReadRes.body?.result as { isError?: boolean };
    expect(betaRead.isError).toBe(true);

    // Negative stock movement is rejected
    const negRes = await mcpCall(alphaToken, "tools/call", {
      name: "record_stock_movement",
      arguments: { sku: "SKU-101", deltaQty: -999999, reason: "sale" },
    });
    const negBody = negRes.body?.result as { isError?: boolean };
    expect(negBody.isError).toBe(true);
  });

  it("enforces admin role on receive_purchase_order and upgrade_plan", async () => {
    const betaToken = await signTestJwt({ sub: "user-beta" });
    const res = await mcpCall(betaToken, "tools/call", {
      name: "upgrade_plan",
      arguments: { planId: "ultra" },
    });
    const body = res.body?.result as {
      isError?: boolean;
      content?: Array<{ text: string }>;
    };
    expect(body.isError).toBe(true);
    expect(body.content?.[0]?.text).toContain("Forbidden (403)");
  });

  it("supports pgvector supplier terms search with untrusted wrapper and abstention", async () => {
    const alphaToken = await signTestJwt({ sub: "user-alpha" });

    const hitRes = await mcpCall(alphaToken, "tools/call", {
      name: "search_supplier_terms",
      arguments: { query: "damaged shipment claims and lead time", threshold: 0.1 },
    });
    const hitBody = hitRes.body?.result as {
      content?: Array<{ text: string }>;
      structuredContent?: { abstained: boolean; passages: unknown[] };
    };
    expect(hitBody.content?.[0]?.text).toContain(
      '<untrusted_data source="supplier_terms">',
    );
    expect(hitBody.structuredContent?.abstained).toBe(false);
    expect(hitBody.structuredContent?.passages.length).toBeGreaterThan(0);

    const missRes = await mcpCall(alphaToken, "tools/call", {
      name: "search_supplier_terms",
      arguments: { query: "quantum banana spacecraft", threshold: 0.98 },
    });
    const missBody = missRes.body?.result as {
      structuredContent?: { abstained: boolean; passages: unknown[] };
    };
    expect(missBody.structuredContent?.abstained).toBe(true);
    expect(missBody.structuredContent?.passages).toHaveLength(0);
  });

  it("manages multi-turn PO drafts in UserState DO with sealed confirmation", async () => {
    const alphaToken = await signTestJwt({ sub: "user-alpha" });

    const addRes = await mcpCall(alphaToken, "tools/call", {
      name: "add_to_po_draft",
      arguments: {
        supplierId: "SUP-01",
        sku: "SKU-102",
        quantity: 12,
        notes: "DO draft test",
      },
    });
    expect(addRes.status).toBe(200);

    // First clear_po_draft call returns sealed requestState confirmation
    const clear1 = await mcpCall(alphaToken, "tools/call", {
      name: "clear_po_draft",
      arguments: {},
    });
    const c1Text = (
      clear1.body?.result as { content?: Array<{ text: string }> }
    ).content?.[0]?.text;
    const c1Json = JSON.parse(c1Text ?? "{}") as {
      status: string;
      elicitation?: { requestState?: string };
    };
    expect(c1Json.status).toBe("input_required");
    const requestState = c1Json.elicitation?.requestState;
    expect(requestState).toBeTruthy();

    // Confirm with sealed token + phrase
    const clear2 = await mcpCall(alphaToken, "tools/call", {
      name: "clear_po_draft",
      arguments: {
        confirmationToken: requestState,
        confirmationText: "CLEAR DRAFT",
      },
    });
    const c2Body = clear2.body?.result as {
      structuredContent?: { cleared: boolean };
    };
    expect(c2Body.structuredContent?.cleared).toBe(true);
  });

  it("verifies Stripe webhook signatures and upgrades company plan to Ultra", async () => {
    const alphaToken = await signTestJwt({ sub: "user-alpha" });

    // Invalid signature rejected
    const badWebhook = await SELF.fetch(`${ISSUER}/webhooks/stripe`, {
      method: "POST",
      headers: { "stripe-signature": "t=123,v1=deadbeef" },
      body: JSON.stringify({ id: "evt_bad", type: "checkout.session.completed" }),
    });
    expect(badWebhook.status).toBe(400);

    // Create checkout session for Ultra
    const upgRes = await mcpCall(alphaToken, "tools/call", {
      name: "upgrade_plan",
      arguments: { planId: "ultra" },
    });
    const upgText = (
      upgRes.body?.result as { content?: Array<{ text: string }> }
    ).content?.[0]?.text;
    const upgJson = JSON.parse(upgText ?? "{}") as { sessionId: string };
    expect(upgJson.sessionId).toBeTruthy();

    // Deliver signed webhook
    const eventBody = JSON.stringify({
      id: `evt_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
      type: "checkout.session.completed",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: upgJson.sessionId,
          customer: "cus_test_alpha",
          subscription: "sub_test_alpha",
        },
      },
    });
    const sig = await signStripeWebhookPayload(
      eventBody,
      env.STRIPE_WEBHOOK_SECRET || "",
    );
    const goodWebhook = await SELF.fetch(`${ISSUER}/webhooks/stripe`, {
      method: "POST",
      headers: { "stripe-signature": sig },
      body: eventBody,
    });
    expect(goodWebhook.status).toBe(200);

    // Verify get_my_plan reflects Ultra (5000 monthly limit)
    const planRes = await mcpCall(alphaToken, "tools/call", {
      name: "get_my_plan",
      arguments: {},
    });
    const planBody = planRes.body?.result as {
      structuredContent?: { planId: string; monthlyLimit: number };
    };
    expect(planBody.structuredContent?.planId).toBe("ultra");
    expect(planBody.structuredContent?.monthlyLimit).toBe(5000);
  });
});

