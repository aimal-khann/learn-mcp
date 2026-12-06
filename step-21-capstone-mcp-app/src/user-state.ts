import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { tenantObjectName, type TenantContext } from "./tenant";

export interface PoDraftItem {
  sku: string;
  quantity: number;
}

export interface PoDraft {
  supplierId: string;
  notes?: string;
  items: PoDraftItem[];
  updatedAt: string;
}

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 20;

export function getUserStateName(
  ctx: Pick<TenantContext, "orgId" | "userId">,
): string {
  return tenantObjectName(ctx, `user:${ctx.userId}`);
}

export function getUserStateStub(
  env: Pick<Env, "USER_STATE">,
  ctx: Pick<TenantContext, "orgId" | "userId">,
): DurableObjectStub<UserState> {
  const name = getUserStateName(ctx);
  const id = env.USER_STATE.idFromName(name);
  return env.USER_STATE.get(id);
}

export class UserState extends DurableObject<Env> {
  async getDraft(): Promise<PoDraft | null> {
    return (await this.ctx.storage.get<PoDraft>("po_draft")) ?? null;
  }

  async addToDraft(input: {
    supplierId?: string;
    notes?: string;
    items: PoDraftItem[];
  }): Promise<PoDraft> {
    const current = await this.getDraft();
    const merged = new Map<string, number>();
    for (const item of current?.items ?? []) {
      merged.set(item.sku, (merged.get(item.sku) ?? 0) + item.quantity);
    }
    for (const item of input.items) {
      merged.set(item.sku, (merged.get(item.sku) ?? 0) + item.quantity);
    }

    const next: PoDraft = {
      supplierId: input.supplierId ?? current?.supplierId ?? "SUP-01",
      notes: input.notes ?? current?.notes,
      items: Array.from(merged.entries()).map(([sku, quantity]) => ({
        sku,
        quantity,
      })),
      updatedAt: new Date().toISOString(),
    };

    await this.ctx.storage.put("po_draft", next);
    await this.ctx.storage.setAlarm(Date.now() + DRAFT_TTL_MS);
    return next;
  }

  async clearDraft(): Promise<{ cleared: boolean }> {
    const deleted = await this.ctx.storage.delete("po_draft");
    return { cleared: deleted };
  }

  async checkWriteRateLimit(): Promise<{
    allowed: boolean;
    remaining: number;
    limit: number;
    retryAfterSeconds: number;
  }> {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const raw = (await this.ctx.storage.get<number[]>("write_timestamps")) ?? [];
    const active = raw.filter((ts) => ts > cutoff);

    if (active.length >= RATE_LIMIT_MAX) {
      const oldest = active[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000),
      );
      await this.ctx.storage.put("write_timestamps", active);
      return {
        allowed: false,
        remaining: 0,
        limit: RATE_LIMIT_MAX,
        retryAfterSeconds,
      };
    }

    active.push(now);
    await this.ctx.storage.put("write_timestamps", active);
    return {
      allowed: true,
      remaining: Math.max(0, RATE_LIMIT_MAX - active.length),
      limit: RATE_LIMIT_MAX,
      retryAfterSeconds: 0,
    };
  }

  async alarm(): Promise<void> {
    const draft = await this.getDraft();
    if (!draft) return;
    const ageMs = Date.now() - Date.parse(draft.updatedAt);
    if (ageMs >= DRAFT_TTL_MS - 1000) {
      await this.ctx.storage.delete("po_draft");
    } else {
      await this.ctx.storage.setAlarm(Date.parse(draft.updatedAt) + DRAFT_TTL_MS);
    }
  }
}
