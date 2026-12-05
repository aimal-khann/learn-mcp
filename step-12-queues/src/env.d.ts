import type { ImportQueueMessage } from "./imports";
import type { UserState } from "./user-state";

export interface Env {
  AI: Ai;
  AUTH_DB: D1Database;
  SETTINGS_KV: KVNamespace;
  USER_STATE: DurableObjectNamespace<UserState>;
  IMPORTS_QUEUE: Queue<ImportQueueMessage>;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  DATABASE_URL: string;
  ENTERPRISE_DATABASE_URL?: string;
  HYPERDRIVE?: Hyperdrive;
  HYPERDRIVE_ENTERPRISE?: Hyperdrive;
  USE_TEST_EMBEDDER?: string;
}
