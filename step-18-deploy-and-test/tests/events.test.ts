import { env } from "cloudflare:test";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";
import {
  listRecentEvents,
  processEventQueueMessage,
  subscribeEvents,
  type EventQueueMessage,
} from "../src/events";
import type { TenantContext } from "../src/tenant";
import { getUserStateStub } from "../src/user-state";

describe("step-15-events", () => {
  const orgA = "org_evt_a";
  const orgB = "org_evt_b";
  const userAId = "u_evt_a";
  const userBId = "u_evt_b";

  const tenantA: TenantContext = {
    userId: userAId,
    orgId: orgA,
    orgName: "Events Co A",
    role: "admin",
    tier: "shared",
    requestId: "req_evt_1",
  };

  const tenantB: TenantContext = {
    userId: userBId,
    orgId: orgB,
    orgName: "Events Co B",
    role: "admin",
    tier: "shared",
    requestId: "req_evt_2",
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
      ).bind(userAId, "User A", "a@evt.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(userBId, "User B", "b@evt.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgA, "Events Co A", "evt-a", now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind(orgB, "Events Co B", "evt-b", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_evt_1", orgA, userAId, "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_evt_2", orgB, userBId, "admin", now),
    ]);
  }, 60_000);

  afterAll(async () => {
    if (!env.DATABASE_URL) return;
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    try {
      for (const orgId of [orgA, orgB]) {
        await sql.begin(async (tx) => {
          await tx`SELECT set_config('app.tenant_id', ${orgId}, true)`;
          await tx`DELETE FROM domain_events WHERE org_id = ${orgId}`;
          await tx`DELETE FROM event_subscriptions WHERE org_id = ${orgId}`;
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
  }, 60_000);

  it("isolates events and subscriptions strictly per company", async () => {
    await subscribeEvents(env, tenantA, ["order.created", "sales.threshold_reached"]);
    await subscribeEvents(env, tenantB, ["order.created", "sales.threshold_reached"]);

    const msg: EventQueueMessage = {
      envelope: { orgId: orgA, userId: userAId, requestId: "req_evt_iso" },
      tier: "shared",
      event: {
        eventId: "EVT-ISO-1",
        type: "order.created",
        orgId: orgA,
        occurredAt: new Date().toISOString(),
        payload: {
          orderId: "ORD-EVT-1",
          total: 120,
          customerName: "Karachi Foods",
        },
      },
    };

    const processed = await processEventQueueMessage(env, msg);
    expect(processed.processed).toBe(true);
    expect(processed.deliveredToUsers).toEqual([userAId]);

    const aEvents = await listRecentEvents(env, tenantA);
    expect(aEvents.events.some((e) => e.eventId === "EVT-ISO-1")).toBe(true);

    const bEvents = await listRecentEvents(env, tenantB);
    expect(bEvents.events.some((e) => e.eventId === "EVT-ISO-1")).toBe(false);
  }, 120_000);

  it("ignores duplicate event deliveries at both Neon and UserState DO layers", async () => {
    const dupMsg: EventQueueMessage = {
      envelope: { orgId: orgA, userId: userAId, requestId: "req_evt_dup" },
      tier: "shared",
      event: {
        eventId: "EVT-DUP-1",
        type: "sales.threshold_reached",
        orgId: orgA,
        occurredAt: new Date().toISOString(),
        payload: {
          month: "2025-12",
          total: 640,
          threshold: 500,
        },
      },
    };

    const first = await processEventQueueMessage(env, dupMsg);
    expect(first.processed).toBe(true);
    expect(first.duplicate).toBe(false);

    const second = await processEventQueueMessage(env, dupMsg);
    expect(second.processed).toBe(false);
    expect(second.duplicate).toBe(true);

    const stub = getUserStateStub(env, tenantA);
    const directDup = await stub.deliverEvent(dupMsg.event);
    expect(directDup.delivered).toBe(false);
    expect(directDup.duplicate).toBe(true);

    const inbox = await stub.listDeliveredEvents(20);
    expect(inbox.filter((e) => e.eventId === "EVT-DUP-1")).toHaveLength(1);
  }, 120_000);
});

