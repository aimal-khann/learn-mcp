import type { Env } from "./env";
import { forTenant } from "./sales";
import {
  createTenantEnvelope,
  type IsolationTier,
  type TenantContext,
  type TenantEnvelope,
} from "./tenant";
import { getUserStateStub } from "./user-state";

/**
 * Supported MCP domain event types.
 *
 * - `order.created`: Emitted when a new order is committed to Neon.
 *   Payload: `{ orderId, total, customerName }` (never includes email or full PII).
 *
 * - `sales.threshold_reached`: Emitted once per month when cumulative monthly sales
 *   reach or cross the company's configured `sales_threshold`.
 *   Payload: `{ month, total, threshold }`.
 */
export type EventType = "order.created" | "sales.threshold_reached";

export interface OrderCreatedPayload {
  orderId: string;
  total: number;
  customerName: string;
}

export interface SalesThresholdReachedPayload {
  month: string;
  total: number;
  threshold: number;
}

export type DomainEvent =
  | {
      eventId: string;
      type: "order.created";
      orgId: string;
      occurredAt: string;
      payload: OrderCreatedPayload;
      suggestedAction?: string;
    }
  | {
      eventId: string;
      type: "sales.threshold_reached";
      orgId: string;
      occurredAt: string;
      payload: SalesThresholdReachedPayload;
      suggestedAction?: string;
    };

export interface EventQueueMessage {
  envelope: TenantEnvelope;
  tier: IsolationTier;
  event: DomainEvent;
}

export async function emitOrderEvents(
  env: Env,
  tenant: TenantContext,
  order: {
    orderId: string;
    orderDate: string;
    customerName: string;
    total: number;
  },
): Promise<DomainEvent[]> {
  const envelope = createTenantEnvelope(tenant);
  const nowIso = new Date().toISOString();
  const events: DomainEvent[] = [
    {
      eventId: `EVT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      type: "order.created",
      orgId: tenant.orgId,
      occurredAt: nowIso,
      payload: {
        orderId: order.orderId,
        total: order.total,
        customerName: order.customerName,
      },
      suggestedAction: "Call list_orders or show the Orders Table widget to review.",
    },
  ];

  const month = order.orderDate.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthStats = await forTenant(env, tenant, async (tx) => {
    const [totals] = await tx<Array<{ monthly_total: number }>>`
      SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS monthly_total
      FROM orders o
      JOIN order_items oi
        ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.order_date >= ${monthStart}::date
        AND o.order_date < (${monthStart}::date + INTERVAL '1 month')
    `;
    const [settings] = await tx<Array<{ sales_threshold: number }>>`
      SELECT sales_threshold::float8 AS sales_threshold
      FROM company_settings
      WHERE org_id = ${tenant.orgId}
      LIMIT 1
    `;
    return {
      monthlyTotal: Number(totals?.monthly_total ?? 0),
      threshold: Number(settings?.sales_threshold ?? 500),
    };
  });

  if (monthStats.monthlyTotal >= monthStats.threshold) {
    const stub = getUserStateStub(env, tenant);
    const shouldEmit = await stub.shouldEmitThreshold(
      month,
      monthStats.threshold,
    );
    if (shouldEmit) {
      events.push({
        eventId: `EVT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        type: "sales.threshold_reached",
        orgId: tenant.orgId,
        occurredAt: nowIso,
        payload: {
          month,
          total: Math.round(monthStats.monthlyTotal * 100) / 100,
          threshold: monthStats.threshold,
        },
        suggestedAction:
          "Start a sales report task with generate_sales_report or show the Sales Chart widget.",
      });
    }
  }

  for (const event of events) {
    await env.EVENTS_QUEUE.send({
      envelope,
      tier: tenant.tier,
      event,
    });
  }

  return events;
}

export async function processEventQueueMessage(
  env: Env,
  msg: EventQueueMessage,
): Promise<{
  processed: boolean;
  duplicate: boolean;
  deliveredToUsers: string[];
}> {
  const { envelope, tier, event } = msg;
  if (event.orgId !== envelope.orgId) {
    throw new Error("Tenant envelope mismatch on queued event.");
  }

  const insertedAndSubscribers = await forTenant(
    env,
    { orgId: envelope.orgId, tier },
    async (tx) => {
      const inserted = await tx<Array<{ event_id: string }>>`
        INSERT INTO domain_events (
          org_id, event_id, event_type, payload_json, created_by_user_id, created_at
        )
        VALUES (
          ${envelope.orgId},
          ${event.eventId},
          ${event.type},
          ${JSON.stringify(event.payload)}::jsonb,
          ${envelope.userId},
          ${event.occurredAt}::timestamptz
        )
        ON CONFLICT (org_id, event_id) DO NOTHING
        RETURNING event_id
      `;

      if (inserted.length === 0) {
        return { duplicate: true, subscribers: [] as Array<{ user_id: string; webhook_url: string | null }> };
      }

      const subscribers = await tx<
        Array<{ user_id: string; webhook_url: string | null }>
      >`
        SELECT user_id, webhook_url
        FROM event_subscriptions
        WHERE org_id = ${envelope.orgId}
          AND event_type = ${event.type}
      `;

      return { duplicate: false, subscribers };
    },
    { seedIfEmpty: false },
  );

  if (insertedAndSubscribers.duplicate) {
    return { processed: false, duplicate: true, deliveredToUsers: [] };
  }

  const deliveredToUsers: string[] = [];
  const targets =
    insertedAndSubscribers.subscribers.length > 0
      ? insertedAndSubscribers.subscribers
      : [{ user_id: envelope.userId, webhook_url: null }];

  for (const sub of targets) {
    // Authority at run time: re-check D1 membership before delivering queued events
    const memberRow = await env.AUTH_DB.prepare(
      `SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
    )
      .bind(envelope.orgId, sub.user_id)
      .first<{ role: string }>();
    if (!memberRow) {
      continue;
    }

    const stub = getUserStateStub(env, {
      orgId: envelope.orgId,
      userId: sub.user_id,
    });
    const res = await stub.deliverEvent(event);
    if (res.delivered) {
      deliveredToUsers.push(sub.user_id);
    }
    if (sub.webhook_url) {
      try {
        await fetch(sub.webhook_url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(event),
          signal: AbortSignal.timeout(2000),
        });
      } catch {
        // Webhook failures must never block queue processing for other subscribers
      }
    }
  }

  return { processed: true, duplicate: false, deliveredToUsers };
}

export async function subscribeEvents(
  env: Env,
  tenant: TenantContext,
  eventTypes: EventType[],
  webhookUrl?: string | null,
) {
  const unique = Array.from(new Set(eventTypes));
  const stub = getUserStateStub(env, tenant);
  const state = await stub.setSubscriptions(unique, webhookUrl ?? null);

  await forTenant(env, tenant, async (tx) => {
    await tx`
      DELETE FROM event_subscriptions
      WHERE org_id = ${tenant.orgId}
        AND user_id = ${tenant.userId}
    `;
    for (const eventType of unique) {
      await tx`
        INSERT INTO event_subscriptions (org_id, user_id, event_type, webhook_url)
        VALUES (${tenant.orgId}, ${tenant.userId}, ${eventType}, ${webhookUrl ?? null})
        ON CONFLICT (org_id, user_id, event_type) DO UPDATE
        SET webhook_url = EXCLUDED.webhook_url
      `;
    }
  });

  return {
    orgId: tenant.orgId,
    userId: tenant.userId,
    ...state,
  };
}

export async function listRecentEvents(
  env: Env,
  tenant: TenantContext,
  limit = 20,
): Promise<{
  orgId: string;
  events: DomainEvent[];
  subscriptions: EventType[];
}> {
  const stub = getUserStateStub(env, tenant);
  const [subState, inboxEvents, dbRows] = await Promise.all([
    stub.getSubscriptions(),
    stub.listDeliveredEvents(limit),
    forTenant(env, tenant, async (tx) => {
      return await tx<
        Array<{
          event_id: string;
          event_type: EventType;
          payload_json: string | Record<string, unknown>;
          created_at: string;
        }>
      >`
        SELECT
          event_id,
          event_type,
          payload_json,
          created_at::text AS created_at
        FROM domain_events
        WHERE org_id = ${tenant.orgId}
        ORDER BY created_at DESC
        LIMIT ${Math.min(50, Math.max(1, limit))}
      `;
    }),
  ]);

  const byId = new Map<string, DomainEvent>();
  for (const ev of inboxEvents) {
    byId.set(ev.eventId, ev);
  }
  for (const row of dbRows) {
    if (byId.has(row.event_id)) continue;
    const payload =
      typeof row.payload_json === "string"
        ? (JSON.parse(row.payload_json) as Record<string, unknown>)
        : row.payload_json;
    byId.set(row.event_id, {
      eventId: row.event_id,
      type: row.event_type,
      orgId: tenant.orgId,
      occurredAt: row.created_at,
      payload: payload as never,
    });
  }

  return {
    orgId: tenant.orgId,
    subscriptions: subState.eventTypes,
    events: Array.from(byId.values())
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, Math.min(50, Math.max(1, limit))),
  };
}

