import type { Env } from "./env";
import { forTenant } from "./sales";
import { createTenantEnvelope, type TenantContext } from "./tenant";
import type { SalesReportSummary, TaskUpdateEventPayload } from "./workflows";

export type McpTaskStatus =
  | "working"
  | "input_required"
  | "completed"
  | "failed"
  | "cancelled";

export interface McpTaskRecord {
  taskId: string;
  status: McpTaskStatus;
  statusMessage?: string;
  createdAt: string;
  lastUpdatedAt: string;
  ttl: number | null;
  pollInterval?: number;
  progress: number;
  currentStep: string;
  year: number;
  startDate: string | null;
  endDate: string | null;
  inputRequests?: Array<{
    requestId: string;
    message: string;
    requestedSchema: Record<string, unknown>;
  }>;
  summary?: SalesReportSummary | null;
  error?: string | null;
}

const DEFAULT_TASK_TTL_MS = 86_400_000;
const DEFAULT_POLL_INTERVAL_MS = 2_000;

function isMultiYearRange(startDate: string, endDate: string): boolean {
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    throw new Error("Invalid date range: endDate must be on or after startDate.");
  }
  const days = (endMs - startMs) / (1000 * 60 * 60 * 24);
  return days > 366;
}

export async function startSalesReportTask(
  env: Env,
  tenant: TenantContext,
  input: { year?: number; startDate?: string; endDate?: string },
): Promise<McpTaskRecord> {
  const year = input.year ?? 2025;
  const startDate = input.startDate ?? `${year}-01-01`;
  const endDate = input.endDate ?? `${year}-12-31`;
  const requireConfirmation = isMultiYearRange(startDate, endDate);

  const taskId = `TSK-${year}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const statusMessage = requireConfirmation
    ? "Large report queued; confirmation will be requested."
    : "Sales report task started.";

  await forTenant(env, tenant, async (tx) => {
    await tx`
      INSERT INTO reports (
        org_id, report_id, year, start_date, end_date,
        created_by_user_id, status, task_status, current_step,
        progress, status_message
      )
      VALUES (
        ${tenant.orgId}, ${taskId}, ${year}, ${startDate}::date, ${endDate}::date,
        ${tenant.userId}, 'running', 'working', 'queued',
        5, ${statusMessage}
      )
    `;
  });

  await env.SALES_REPORT_WORKFLOW.create({
    id: taskId,
    params: {
      envelope: createTenantEnvelope(tenant),
      tier: tenant.tier,
      reportId: taskId,
      year,
      startDate,
      endDate,
      requireConfirmation,
      requireManagerApproval: false,
    },
  });

  return {
    taskId,
    status: "working",
    statusMessage,
    createdAt: nowIso,
    lastUpdatedAt: nowIso,
    ttl: DEFAULT_TASK_TTL_MS,
    pollInterval: DEFAULT_POLL_INTERVAL_MS,
    progress: 5,
    currentStep: "queued",
    year,
    startDate,
    endDate,
    summary: null,
  };
}

export async function getTask(
  env: Env,
  tenant: TenantContext,
  taskId: string,
): Promise<McpTaskRecord> {
  const row = await forTenant(env, tenant, async (tx) => {
    const rows = await tx<
      Array<{
        report_id: string;
        year: number;
        start_date: string | null;
        end_date: string | null;
        task_status: McpTaskStatus;
        current_step: string;
        progress: number;
        status_message: string | null;
        input_request_json: {
          requestId: string;
          message: string;
          requestedSchema: Record<string, unknown>;
        } | null;
        summary_json: SalesReportSummary | null;
        error_message: string | null;
        created_at: string;
        updated_at: string;
      }>
    >`
      SELECT
        report_id,
        year,
        start_date::text AS start_date,
        end_date::text AS end_date,
        task_status,
        current_step,
        progress,
        status_message,
        input_request_json,
        summary_json,
        error_message,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM reports
      WHERE org_id = ${tenant.orgId}
        AND report_id = ${taskId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  if (!row) {
    throw new Error(`Task "${taskId}" not found for your company.`);
  }

  const parsedSummary =
    typeof row.summary_json === "string"
      ? (JSON.parse(row.summary_json) as SalesReportSummary)
      : row.summary_json;

  return {
    taskId: row.report_id,
    status: row.task_status,
    ...(row.status_message ? { statusMessage: row.status_message } : {}),
    createdAt: row.created_at,
    lastUpdatedAt: row.updated_at,
    ttl: DEFAULT_TASK_TTL_MS,
    pollInterval: DEFAULT_POLL_INTERVAL_MS,
    progress: row.progress,
    currentStep: row.current_step,
    year: row.year,
    startDate: row.start_date,
    endDate: row.end_date,
    ...(row.task_status === "input_required" && row.input_request_json
      ? { inputRequests: [row.input_request_json] }
      : {}),
    ...(row.task_status === "completed" ? { summary: parsedSummary } : {}),
    ...(row.error_message ? { error: row.error_message } : {}),
  };
}

export async function cancelTask(
  env: Env,
  tenant: TenantContext,
  taskId: string,
): Promise<McpTaskRecord> {
  const existing = await getTask(env, tenant, taskId);

  if (existing.status === "completed" || existing.status === "cancelled") {
    return existing;
  }

  try {
    await Promise.race([
      (async () => {
        const instance = await env.SALES_REPORT_WORKFLOW.get(taskId);
        await instance.terminate();
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  } catch {
    // Workflow instance may already be terminated or absent in unit tests
  }

  const cancelMsg = "Task cancelled by user.";
  await forTenant(
    env,
    tenant,
    async (tx) => {
      await tx`
        UPDATE reports
        SET status = 'cancelled',
            task_status = 'cancelled',
            current_step = 'cancelled',
            input_request_json = NULL,
            status_message = ${cancelMsg},
            error_message = ${cancelMsg},
            updated_at = NOW()
        WHERE org_id = ${tenant.orgId}
          AND report_id = ${taskId}
      `;
    },
    { seedIfEmpty: false },
  );

  return await getTask(env, tenant, taskId);
}

export async function updateTask(
  env: Env,
  tenant: TenantContext,
  taskId: string,
  confirmed: boolean,
): Promise<McpTaskRecord> {
  const ownerRow = await forTenant(env, tenant, async (tx) => {
    const rows = await tx<
      Array<{ report_id: string; created_by_user_id: string; task_status: string }>
    >`
      SELECT report_id, created_by_user_id, task_status
      FROM reports
      WHERE org_id = ${tenant.orgId}
        AND report_id = ${taskId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  if (!ownerRow) {
    throw new Error(`Task "${taskId}" not found for your company.`);
  }

  if (ownerRow.created_by_user_id !== tenant.userId) {
    throw new Error(
      `Only the user who started task "${taskId}" can answer its confirmation prompt.`,
    );
  }

  const instance = await env.SALES_REPORT_WORKFLOW.get(taskId);
  await instance.sendEvent({
    type: "task-confirmation",
    payload: {
      orgId: tenant.orgId,
      userId: tenant.userId,
      confirmed,
      respondedAt: new Date().toISOString(),
    } satisfies TaskUpdateEventPayload,
  });

  return await getTask(env, tenant, taskId);
}

export async function listTasks(
  env: Env,
  tenant: TenantContext,
  limit = 20,
): Promise<McpTaskRecord[]> {
  const rows = await forTenant(env, tenant, async (tx) => {
    return await tx<
      Array<{
        report_id: string;
        year: number;
        start_date: string | null;
        end_date: string | null;
        task_status: McpTaskStatus;
        current_step: string;
        progress: number;
        status_message: string | null;
        created_at: string;
        updated_at: string;
      }>
    >`
      SELECT
        report_id,
        year,
        start_date::text AS start_date,
        end_date::text AS end_date,
        task_status,
        current_step,
        progress,
        status_message,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM reports
      WHERE org_id = ${tenant.orgId}
      ORDER BY created_at DESC
      LIMIT ${Math.min(50, Math.max(1, limit))}
    `;
  });

  return rows.map((r) => ({
    taskId: r.report_id,
    status: r.task_status,
    ...(r.status_message ? { statusMessage: r.status_message } : {}),
    createdAt: r.created_at,
    lastUpdatedAt: r.updated_at,
    ttl: DEFAULT_TASK_TTL_MS,
    pollInterval: DEFAULT_POLL_INTERVAL_MS,
    progress: r.progress,
    currentStep: r.current_step,
    year: r.year,
    startDate: r.start_date,
    endDate: r.end_date,
  }));
}

