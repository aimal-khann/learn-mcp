import type { CompanyBilling } from "./company-billing";
import type { UserState } from "./user-state";

export interface Env {
  AI: Ai;
  AUTH_DB: D1Database;
  SETTINGS_KV: KVNamespace;
  USER_STATE: DurableObjectNamespace<UserState>;
  COMPANY_BILLING: DurableObjectNamespace<CompanyBilling>;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  DATABASE_URL: string;
  ENTERPRISE_DATABASE_URL?: string;
  HYPERDRIVE?: Hyperdrive;
  HYPERDRIVE_ENTERPRISE?: Hyperdrive;
  USE_TEST_EMBEDDER?: string;
  ELICITATION_HMAC_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}
