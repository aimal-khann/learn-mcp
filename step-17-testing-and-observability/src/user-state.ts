import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import type { DomainEvent, EventType } from "./events";
import { tenantObjectName, type TenantContext } from "./tenant";

export interface DraftItem {
  productId: string;
  quantity: number;
}

export interface DraftOrder {
  customerId?: string;
  orderDate?: string;
  status?: "paid" | "pending";
  items: DraftItem[];
  updatedAt: string;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export interface EventSubscriptionState {
  eventTypes: EventType[];
  webhookUrl: string | null;
  updatedAt: string;
}

const DRAFT_KEY = "draft";
const RATE_KEY = "write_timestamps";
const SUBSCRIPTIONS_KEY = "event_subscriptions";
const EVENTS_INBOX_KEY = "event_inbox";
const SEEN_EVENTS_KEY = "seen_event_ids";
const THRESHOLDS_KEY = "last_thresholds_sent";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const WRITE_LIMIT_PER_MINUTE = 20;
const WINDOW_MS = 60_000;
const MAX_INBOX_EVENTS = 50;
const MAX_SEEN_IDS = 200;

/**
 * Per-user strongly consistent Durable Object storing:
 * 1. Multi-turn draft orders (with 24-hour alarm cleanup)
 * 2. Exact sliding-window rate-limit counter for write tools (20/min)
 * 3. Event subscriptions, deduplicated event inbox, and last threshold sent per month
 */
export class UserState extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async checkWriteRateLimit(
    limit = WRITE_LIMIT_PER_MINUTE,
    windowMs = WINDOW_MS,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - windowMs;
    const raw = (await this.ctx.storage.get<number[]>(RATE_KEY)) ?? [];
    const active = raw.filter((ts) => ts > cutoff);

    if (active.length >= limit) {
      const oldest = active[0]!;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + windowMs - now) / 1000),
      );
      await this.ctx.storage.put(RATE_KEY, active);
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    active.push(now);
    await this.ctx.storage.put(RATE_KEY, active);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - active.length),
      retryAfterSeconds: 0,
    };
  }

  async viewDraft(): Promise<DraftOrder | null> {
    return (await this.ctx.storage.get<DraftOrder>(DRAFT_KEY)) ?? null;
  }

  async addToDraft(input: {
    customerId?: string;
    orderDate?: string;
    status?: "paid" | "pending";
    items?: DraftItem[];
  }): Promise<DraftOrder> {
    const existing = await this.viewDraft();
    const mergedItems: DraftItem[] = existing ? [...existing.items] : [];

    for (const item of input.items ?? []) {
      const idx = mergedItems.findIndex((x) => x.productId === item.productId);
      if (idx >= 0) {
        mergedItems[idx] = {
          productId: item.productId,
          quantity: mergedItems[idx]!.quantity + item.quantity,
        };
      } else {
        mergedItems.push({ productId: item.productId, quantity: item.quantity });
      }
    }

    const next: DraftOrder = {
      customerId: input.customerId ?? existing?.customerId,
      orderDate: input.orderDate ?? existing?.orderDate,
      status: input.status ?? existing?.status ?? "paid",
      items: mergedItems,
      updatedAt: new Date().toISOString(),
    };

    await this.ctx.storage.put(DRAFT_KEY, next);
    await this.ctx.storage.setAlarm(Date.now() + ONE_DAY_MS);
    return next;
  }

  async clearDraft(): Promise<{ cleared: boolean }> {
    const existed = await this.ctx.storage.delete(DRAFT_KEY);
    return { cleared: existed };
  }

  async getSubscriptions(): Promise<EventSubscriptionState> {
    return (
      (await this.ctx.storage.get<EventSubscriptionState>(SUBSCRIPTIONS_KEY)) ?? {
        eventTypes: [],
        webhookUrl: null,
        updatedAt: new Date(0).toISOString(),
      }
    );
  }

  async setSubscriptions(
    eventTypes: EventType[],
    webhookUrl?: string | null,
  ): Promise<EventSubscriptionState> {
    const unique = Array.from(new Set(eventTypes));
    const state: EventSubscriptionState = {
      eventTypes: unique,
      webhookUrl: webhookUrl ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.ctx.storage.put(SUBSCRIPTIONS_KEY, state);
    return state;
  }

  async deliverEvent(
    event: DomainEvent,
  ): Promise<{ delivered: boolean; duplicate: boolean }> {
    const seen = (await this.ctx.storage.get<string[]>(SEEN_EVENTS_KEY)) ?? [];
    if (seen.includes(event.eventId)) {
      return { delivered: false, duplicate: true };
    }

    const nextSeen = [event.eventId, ...seen].slice(0, MAX_SEEN_IDS);
    const inbox = (await this.ctx.storage.get<DomainEvent[]>(EVENTS_INBOX_KEY)) ?? [];
    const nextInbox = [event, ...inbox].slice(0, MAX_INBOX_EVENTS);

    await this.ctx.storage.put(SEEN_EVENTS_KEY, nextSeen);
    await this.ctx.storage.put(EVENTS_INBOX_KEY, nextInbox);
    return { delivered: true, duplicate: false };
  }

  async listDeliveredEvents(limit = 20): Promise<DomainEvent[]> {
    const inbox = (await this.ctx.storage.get<DomainEvent[]>(EVENTS_INBOX_KEY)) ?? [];
    return inbox.slice(0, Math.min(50, Math.max(1, limit)));
  }

  async shouldEmitThreshold(month: string, threshold: number): Promise<boolean> {
    const sent =
      (await this.ctx.storage.get<Record<string, number>>(THRESHOLDS_KEY)) ?? {};
    if (sent[month] !== undefined && sent[month] >= threshold) {
      return false;
    }
    sent[month] = threshold;
    await this.ctx.storage.put(THRESHOLDS_KEY, sent);
    return true;
  }

  async alarm(): Promise<void> {
    const draft = await this.viewDraft();
    if (!draft) return;
    const ageMs = Date.now() - Date.parse(draft.updatedAt);
    if (!Number.isFinite(ageMs) || ageMs >= ONE_DAY_MS) {
      await this.ctx.storage.delete(DRAFT_KEY);
    } else {
      await this.ctx.storage.setAlarm(Date.parse(draft.updatedAt) + ONE_DAY_MS);
    }
  }
}

export function getUserStateName(
  tenant: Pick<TenantContext, "orgId" | "userId">,
): string {
  return tenantObjectName(tenant, `user:${tenant.userId}`);
}

export function getUserStateStub(
  env: Pick<Env, "USER_STATE">,
  tenant: Pick<TenantContext, "orgId" | "userId">,
): DurableObjectStub<UserState> {
  const name = getUserStateName(tenant);
  const id = env.USER_STATE.idFromName(name);
  return env.USER_STATE.get(id);
}
