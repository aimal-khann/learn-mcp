import type { CompanyBilling } from "./company-billing";
import type { EventQueueMessage } from "./events";
import type { ImportQueueMessage } from "./imports";
import type { UserState } from "./user-state";
import type { SalesReportWorkflowParams } from "./workflows";

export interface Env {
  AI: Ai;
  AUTH_DB: D1Database;
  SETTINGS_KV: KVNamespace;
  USER_STATE: DurableObjectNamespace<UserState>;
  COMPANY_BILLING: DurableObjectNamespace<CompanyBilling>;
  IMPORTS_QUEUE: Queue<ImportQueueMessage>;
  EVENTS_QUEUE: Queue<EventQueueMessage>;
  SALES_REPORT_WORKFLOW: Workflow<SalesReportWorkflowParams>;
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
