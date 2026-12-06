import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { tenantObjectName, type TenantContext } from "./tenant";

export interface CompanyUsageSnapshot {
  month: string;
  planId: string;
  monthlyLimit: number;
  used: number;
  remaining: number;
}

export class CompanyBilling extends DurableObject<Env> {
  private currentMonth(): string {
    return new Date().toISOString().slice(0, 7);
  }

  async checkAndIncrementUsage(
    planId: string,
    monthlyLimit: number,
    weight = 1,
  ): Promise<{ allowed: boolean } & CompanyUsageSnapshot> {
    const month = this.currentMonth();
    const storedMonth = (await this.ctx.storage.get<string>("month")) ?? month;
    let used =
      storedMonth === month
        ? ((await this.ctx.storage.get<number>("used")) ?? 0)
        : 0;

    if (storedMonth !== month) {
      await this.ctx.storage.put("month", month);
      await this.ctx.storage.put("used", 0);
    }

    await this.ctx.storage.put("planId", planId);
    await this.ctx.storage.put("monthlyLimit", monthlyLimit);

    if (used + weight > monthlyLimit) {
      return {
        allowed: false,
        month,
        planId,
        monthlyLimit,
        used,
        remaining: Math.max(0, monthlyLimit - used),
      };
    }

    used += weight;
    await this.ctx.storage.put("used", used);
    return {
      allowed: true,
      month,
      planId,
      monthlyLimit,
      used,
      remaining: Math.max(0, monthlyLimit - used),
    };
  }

  async getUsage(
    planId: string,
    monthlyLimit: number,
  ): Promise<CompanyUsageSnapshot> {
    const month = this.currentMonth();
    const storedMonth = (await this.ctx.storage.get<string>("month")) ?? month;
    const used =
      storedMonth === month
        ? ((await this.ctx.storage.get<number>("used")) ?? 0)
        : 0;
    return {
      month,
      planId,
      monthlyLimit,
      used,
      remaining: Math.max(0, monthlyLimit - used),
    };
  }

  async setUsageForTest(used: number): Promise<void> {
    await this.ctx.storage.put("month", this.currentMonth());
    await this.ctx.storage.put("used", used);
  }
}

export function getCompanyBillingStub(
  env: Pick<Env, "COMPANY_BILLING">,
  ctx: Pick<TenantContext, "orgId">,
): DurableObjectStub<CompanyBilling> {
  const name = tenantObjectName(ctx, "billing");
  const id = env.COMPANY_BILLING.idFromName(name);
  return env.COMPANY_BILLING.get(id);
}

