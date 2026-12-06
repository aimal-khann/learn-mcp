import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import type { Env } from "./env";
import { forTenant } from "./sales";
import {
  createTenantEnvelope,
  type IsolationTier,
  type TenantContext,
  type TenantEnvelope,
} from "./tenant";

export interface SalesReportWorkflowParams {
  envelope: TenantEnvelope;
  tier: IsolationTier;
  reportId: string;
  year: number;
  startDate?: string;
  endDate?: string;
  requireConfirmation?: boolean;
  requireManagerApproval?: boolean;
}

export interface ApprovalEventPayload {
  approverUserId: string;
  approvedAt: string;
}

export interface TaskUpdateEventPayload {
  orgId: string;
  userId: string;
  confirmed: boolean;
  respondedAt: string;
}

interface OrderLineRow {
  order_id: string;
  order_date: string;
  customer_id: string;
  customer_name: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
}

export interface SalesReportSummary {
  year: number;
  startDate?: string;
  endDate?: string;
  orderCount: number;
  totalRevenue: number;
  byMonth: Array<{ month: string; revenue: number; orderCount: number }>;
  byProduct: Array<{
    productId: string;
    productName: string;
    quantity: number;
    revenue: number;
  }>;
  byCustomer: Array<{
    customerId: string;
    customerName: string;
    orderCount: number;
    revenue: number;
  }>;
}

const PAGE_SIZE = 50;

function isAdminRole(role: string | null | undefined): boolean {
  const normalized = (role ?? "").trim().toLowerCase();
  return normalized === "admin" || normalized === "owner";
}

export async function checkRunAuthority(
  authDb: D1Database,
  orgId: string,
  starterUserId: string,
  approverUserId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const approver = await authDb
    .prepare(
      `SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
    )
    .bind(orgId, approverUserId)
    .first<{ role: string }>();

  if (!approver || !isAdminRole(approver.role)) {
    return {
      ok: false,
      reason: `Refused: approver "${approverUserId}" is no longer an admin of company "${orgId}".`,
    };
  }

  const starter = await authDb
    .prepare(
      `SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
    )
    .bind(orgId, starterUserId)
    .first<{ role: string }>();

  if (!starter) {
    return {
      ok: false,
      reason: `Refused: report starter "${starterUserId}" is no longer a member of company "${orgId}".`,
    };
  }

  return { ok: true };
}

export async function verifyTaskUpdateAuthority(
  env: Env,
  params: SalesReportWorkflowParams,
  payload: TaskUpdateEventPayload,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  let reason: string | null = null;

  if (
    payload.orgId !== params.envelope.orgId ||
    payload.userId !== params.envelope.userId
  ) {
    reason =
      "Cancelled: confirmation must come from the same company and user who started the task.";
  } else {
    const member = await env.AUTH_DB.prepare(
      `SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
    )
      .bind(params.envelope.orgId, params.envelope.userId)
      .first<{ role: string }>();

    if (!member) {
      reason = `Cancelled: starter "${params.envelope.userId}" is no longer a member of company "${params.envelope.orgId}".`;
    } else if (!payload.confirmed) {
      reason = "Cancelled: user declined the large-report confirmation prompt.";
    }
  }

  if (reason) {
    await forTenant(
      env,
      { orgId: params.envelope.orgId, tier: params.tier },
      async (tx) => {
        await tx`
          UPDATE reports
          SET status = 'cancelled',
              task_status = 'cancelled',
              current_step = 'cancelled',
              input_request_json = NULL,
              status_message = ${reason},
              error_message = ${reason},
              updated_at = NOW()
          WHERE org_id = ${params.envelope.orgId}
            AND report_id = ${params.reportId}
        `;
      },
      { seedIfEmpty: false },
    );
    return { ok: false, reason };
  }

  await forTenant(
    env,
    { orgId: params.envelope.orgId, tier: params.tier },
    async (tx) => {
      await tx`
        UPDATE reports
        SET task_status = 'working',
            current_step = 'reading-orders',
            progress = 25,
            input_request_json = NULL,
            status_message = 'Confirmation verified. Reading orders...',
            updated_at = NOW()
        WHERE org_id = ${params.envelope.orgId}
          AND report_id = ${params.reportId}
      `;
    },
    { seedIfEmpty: false },
  );

  return { ok: true };
}

export async function verifyAndPublishReport(
  env: Env,
  params: SalesReportWorkflowParams,
  approverUserId: string,
): Promise<{ status: "published" | "refused"; reason?: string }> {
  const auth = await checkRunAuthority(
    env.AUTH_DB,
    params.envelope.orgId,
    params.envelope.userId,
    approverUserId,
  );

  if (!auth.ok) {
    await forTenant(
      env,
      { orgId: params.envelope.orgId, tier: params.tier },
      async (tx) => {
        await tx`
          UPDATE reports
          SET status = 'refused',
              task_status = 'failed',
              current_step = 'refused',
              approved_by_user_id = NULL,
              status_message = ${auth.reason},
              error_message = ${auth.reason},
              updated_at = NOW()
          WHERE org_id = ${params.envelope.orgId}
            AND report_id = ${params.reportId}
        `;
      },
      { seedIfEmpty: false },
    );
    return { status: "refused", reason: auth.reason };
  }

  const billingStatus = await forTenant(
    env,
    { orgId: params.envelope.orgId, tier: params.tier },
    async (tx) => {
      const rows = await tx<Array<{ status: string }>>`
        SELECT status FROM company_billing WHERE org_id = ${params.envelope.orgId} LIMIT 1
      `;
      return rows[0]?.status ?? "active";
    },
    { seedIfEmpty: false },
  );

  if (billingStatus === "canceled") {
    const reason = "Refused: company subscription was canceled before publish.";
    await forTenant(
      env,
      { orgId: params.envelope.orgId, tier: params.tier },
      async (tx) => {
        await tx`
          UPDATE reports
          SET status = 'refused',
              task_status = 'failed',
              current_step = 'refused',
              approved_by_user_id = NULL,
              status_message = ${reason},
              error_message = ${reason},
              updated_at = NOW()
          WHERE org_id = ${params.envelope.orgId}
            AND report_id = ${params.reportId}
        `;
      },
      { seedIfEmpty: false },
    );
    return { status: "refused", reason };
  }

  await forTenant(
    env,
    { orgId: params.envelope.orgId, tier: params.tier },
    async (tx) => {
      await tx`
        UPDATE reports
        SET status = 'published',
            task_status = 'completed',
            current_step = 'published',
            progress = 100,
            approved_by_user_id = ${approverUserId},
            status_message = 'Sales report published.',
            error_message = NULL,
            published_at = COALESCE(published_at, NOW()),
            updated_at = NOW()
        WHERE org_id = ${params.envelope.orgId}
          AND report_id = ${params.reportId}
      `;
    },
    { seedIfEmpty: false },
  );

  return { status: "published" };
}

export function computeSalesSummary(
  year: number,
  rows: OrderLineRow[],
  startDate?: string,
  endDate?: string,
): SalesReportSummary {
  const orderIds = new Set<string>();
  const monthMap = new Map<string, { revenue: number; orders: Set<string> }>();
  const productMap = new Map<
    string,
    { productName: string; quantity: number; revenue: number }
  >();
  const customerMap = new Map<
    string,
    { customerName: string; orders: Set<string>; revenue: number }
  >();

  let totalRevenue = 0;

  for (const row of rows) {
    const qty = Number(row.quantity) || 0;
    const price = Number(row.unit_price) || 0;
    const lineTotal = Math.round(qty * price * 100) / 100;
    totalRevenue = Math.round((totalRevenue + lineTotal) * 100) / 100;
    orderIds.add(row.order_id);

    const month = String(row.order_date).slice(0, 7);
    const mEntry = monthMap.get(month) ?? { revenue: 0, orders: new Set() };
    mEntry.revenue = Math.round((mEntry.revenue + lineTotal) * 100) / 100;
    mEntry.orders.add(row.order_id);
    monthMap.set(month, mEntry);

    const pEntry = productMap.get(row.product_id) ?? {
      productName: row.product_name,
      quantity: 0,
      revenue: 0,
    };
    pEntry.quantity += qty;
    pEntry.revenue = Math.round((pEntry.revenue + lineTotal) * 100) / 100;
    productMap.set(row.product_id, pEntry);

    const cEntry = customerMap.get(row.customer_id) ?? {
      customerName: row.customer_name,
      orders: new Set(),
      revenue: 0,
    };
    cEntry.orders.add(row.order_id);
    cEntry.revenue = Math.round((cEntry.revenue + lineTotal) * 100) / 100;
    customerMap.set(row.customer_id, cEntry);
  }

  return {
    year,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    orderCount: orderIds.size,
    totalRevenue,
    byMonth: Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({
        month,
        revenue: v.revenue,
        orderCount: v.orders.size,
      })),
    byProduct: Array.from(productMap.entries())
      .map(([productId, v]) => ({
        productId,
        productName: v.productName,
        quantity: v.quantity,
        revenue: v.revenue,
      }))
      .sort((a, b) => b.revenue - a.revenue),
    byCustomer: Array.from(customerMap.entries())
      .map(([customerId, v]) => ({
        customerId,
        customerName: v.customerName,
        orderCount: v.orders.size,
        revenue: v.revenue,
      }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

export async function fetchOrderLinesPage(
  env: Env,
  orgId: string,
  tier: IsolationTier,
  year: number,
  page: number,
  rangeStart?: string,
  rangeEnd?: string,
): Promise<OrderLineRow[]> {
  const startDate = rangeStart ?? `${year}-01-01`;
  const endDate = rangeEnd ?? `${year}-12-31`;
  return await forTenant(
    env,
    { orgId, tier },
    async (tx) => {
      return await tx<OrderLineRow[]>`
        SELECT
          o.order_id,
          o.order_date::text AS order_date,
          o.customer_id,
          c.name AS customer_name,
          oi.product_id,
          p.name AS product_name,
          oi.quantity::int AS quantity,
          oi.unit_price::float8 AS unit_price
        FROM orders o
        JOIN customers c
          ON c.org_id = o.org_id AND c.customer_id = o.customer_id
        JOIN order_items oi
          ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        JOIN products p
          ON p.org_id = oi.org_id AND p.product_id = oi.product_id
        WHERE o.order_date >= ${startDate}::date
          AND o.order_date <= ${endDate}::date
        ORDER BY o.order_id ASC, oi.line_number ASC
        LIMIT ${PAGE_SIZE}
        OFFSET ${page * PAGE_SIZE}
      `;
    },
  );
}

export class GenerateSalesReportWorkflow extends WorkflowEntrypoint<
  Env,
  SalesReportWorkflowParams
> {
  async run(
    event: WorkflowEvent<SalesReportWorkflowParams>,
    step: WorkflowStep,
  ) {
    const params = event.payload;
    const { envelope, tier, reportId, year } = params;
    const startDate = params.startDate ?? `${year}-01-01`;
    const endDate = params.endDate ?? `${year}-12-31`;
    const requireConfirmation = Boolean(params.requireConfirmation);
    const requireManagerApproval = params.requireManagerApproval !== false;

    await step.do("init-report", async () => {
      await forTenant(
        this.env,
        { orgId: envelope.orgId, tier },
        async (tx) => {
          await tx`
            INSERT INTO reports (
              org_id, report_id, year, start_date, end_date,
              created_by_user_id, status, task_status, current_step,
              progress, status_message
            )
            VALUES (
              ${envelope.orgId}, ${reportId}, ${year}, ${startDate}::date, ${endDate}::date,
              ${envelope.userId}, 'running', 'working', 'reading-orders',
              10, 'Started sales report job.'
            )
            ON CONFLICT (org_id, report_id) DO UPDATE
            SET current_step = CASE
                  WHEN reports.status = 'running' THEN 'reading-orders'
                  ELSE reports.current_step
                END,
                progress = GREATEST(reports.progress, 10),
                updated_at = NOW()
          `;
        },
      );
    });

    if (requireConfirmation) {
      await step.do("request-large-report-confirmation", async () => {
        const inputRequest = {
          requestId: reportId,
          message: `This report covers ${startDate} through ${endDate} (more than 12 months). Confirm to run it.`,
          requestedSchema: {
            type: "object",
            properties: {
              confirm: {
                type: "boolean",
                title: "Confirm large report",
                description: "Set to true to proceed with generating the multi-year report.",
              },
            },
            required: ["confirm"],
          },
        };
        await forTenant(
          this.env,
          { orgId: envelope.orgId, tier },
          async (tx) => {
            await tx`
              UPDATE reports
              SET task_status = 'input_required',
                  current_step = 'awaiting-confirmation',
                  progress = 15,
                  status_message = ${inputRequest.message},
                  input_request_json = ${JSON.stringify(inputRequest)}::jsonb,
                  updated_at = NOW()
              WHERE org_id = ${envelope.orgId}
                AND report_id = ${reportId}
            `;
          },
          { seedIfEmpty: false },
        );
      });

      let confirmEvent: { payload: TaskUpdateEventPayload };
      try {
        confirmEvent = await step.waitForEvent<TaskUpdateEventPayload>(
          "wait-for-task-update",
          {
            type: "task-confirmation",
            timeout: "24 hours",
          },
        );
      } catch {
        await step.do("mark-confirmation-timeout", async () => {
          await forTenant(
            this.env,
            { orgId: envelope.orgId, tier },
            async (tx) => {
              await tx`
                UPDATE reports
                SET status = 'cancelled',
                    task_status = 'cancelled',
                    current_step = 'confirmation-timeout',
                    input_request_json = NULL,
                    status_message = 'Confirmation timed out after 24 hours.',
                    error_message = 'Confirmation timed out after 24 hours.',
                    updated_at = NOW()
                WHERE org_id = ${envelope.orgId}
                  AND report_id = ${reportId}
              `;
            },
            { seedIfEmpty: false },
          );
        });
        return { reportId, status: "cancelled", reason: "confirmation-timeout" };
      }

      const authCheck = await step.do("verify-task-update-authority", async () => {
        return await verifyTaskUpdateAuthority(
          this.env,
          params,
          confirmEvent.payload,
        );
      });

      if (!authCheck.ok) {
        return { reportId, status: "cancelled", reason: authCheck.reason };
      }
    }

    const allLines: OrderLineRow[] = [];
    let page = 0;
    while (true) {
      const pageRows = await step.do(
        `fetch-orders-page-${page + 1}`,
        async () => {
          const rows = await fetchOrderLinesPage(
            this.env,
            envelope.orgId,
            tier,
            year,
            page,
            startDate,
            endDate,
          );
          const progress = Math.min(75, 30 + (page + 1) * 15);
          await forTenant(
            this.env,
            { orgId: envelope.orgId, tier },
            async (tx) => {
              await tx`
                UPDATE reports
                SET current_step = ${`reading-orders-page-${page + 1}`},
                    progress = GREATEST(progress, ${progress}),
                    status_message = ${`Fetched page ${page + 1} (${rows.length} order lines).`},
                    updated_at = NOW()
                WHERE org_id = ${envelope.orgId}
                  AND report_id = ${reportId}
                  AND task_status = 'working'
              `;
            },
            { seedIfEmpty: false },
          );
          return rows;
        },
      );

      allLines.push(...pageRows);
      if (pageRows.length < PAGE_SIZE) {
        break;
      }
      page++;
    }

    const summary = await step.do("compute-report-summaries", async () => {
      const computed = computeSalesSummary(year, allLines, startDate, endDate);
      await forTenant(
        this.env,
        { orgId: envelope.orgId, tier },
        async (tx) => {
          await tx`
            UPDATE reports
            SET current_step = 'computing-summaries',
                progress = 85,
                status_message = 'Computed monthly, product, and customer summaries.',
                updated_at = NOW()
            WHERE org_id = ${envelope.orgId}
              AND report_id = ${reportId}
              AND task_status = 'working'
          `;
        },
        { seedIfEmpty: false },
      );
      return computed;
    });

    if (!requireManagerApproval) {
      await step.do("save-and-complete-report", async () => {
        await forTenant(
          this.env,
          { orgId: envelope.orgId, tier },
          async (tx) => {
            await tx`
              UPDATE reports
              SET status = 'published',
                  task_status = 'completed',
                  current_step = 'completed',
                  progress = 100,
                  summary_json = ${JSON.stringify(summary)}::jsonb,
                  status_message = 'Sales report completed.',
                  published_at = COALESCE(published_at, NOW()),
                  updated_at = NOW()
              WHERE org_id = ${envelope.orgId}
                AND report_id = ${reportId}
            `;
          },
          { seedIfEmpty: false },
        );
      });

      return { reportId, year, status: "completed", summary };
    }

    await step.do("save-draft-report", async () => {
      await forTenant(
        this.env,
        { orgId: envelope.orgId, tier },
        async (tx) => {
          await tx`
            UPDATE reports
            SET status = 'awaiting_approval',
                task_status = 'working',
                current_step = 'awaiting-approval',
                progress = 90,
                status_message = 'Draft report saved; waiting for manager approval.',
                summary_json = ${JSON.stringify(summary)}::jsonb,
                updated_at = NOW()
            WHERE org_id = ${envelope.orgId}
              AND report_id = ${reportId}
              AND status IN ('running', 'awaiting_approval')
          `;
        },
        { seedIfEmpty: false },
      );
    });

    let approvalEvent: { payload: ApprovalEventPayload };
    try {
      approvalEvent = await step.waitForEvent<ApprovalEventPayload>(
        "wait-for-manager-approval",
        {
          type: "report-approval",
          timeout: "24 hours",
        },
      );
    } catch {
      await step.do("mark-approval-timeout", async () => {
        await forTenant(
          this.env,
          { orgId: envelope.orgId, tier },
          async (tx) => {
            await tx`
              UPDATE reports
              SET status = 'refused',
                  task_status = 'failed',
                  current_step = 'approval-timeout',
                  status_message = 'Approval timed out after 24 hours.',
                  error_message = 'Approval timed out after 24 hours.',
                  updated_at = NOW()
              WHERE org_id = ${envelope.orgId}
                AND report_id = ${reportId}
            `;
          },
          { seedIfEmpty: false },
        );
      });
      return { reportId, status: "refused", reason: "approval-timeout" };
    }

    const publishResult = await step.do(
      "verify-authority-and-publish",
      async () => {
        return await verifyAndPublishReport(
          this.env,
          params,
          approvalEvent.payload.approverUserId,
        );
      },
    );

    return {
      reportId,
      year,
      status: publishResult.status,
      reason: publishResult.reason ?? null,
    };
  }
}

export async function startSalesReport(
  env: Env,
  tenant: TenantContext,
  year: number,
) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error("Year must be an integer between 2000 and 2100.");
  }

  const reportId = `RPT-${year}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;

  await forTenant(env, tenant, async (tx) => {
    await tx`
      INSERT INTO reports (
        org_id, report_id, year, start_date, end_date,
        created_by_user_id, status, task_status, current_step,
        progress, status_message
      )
      VALUES (
        ${tenant.orgId}, ${reportId}, ${year}, ${startDate}::date, ${endDate}::date,
        ${tenant.userId}, 'running', 'working', 'queued',
        5, 'Queued sales report Workflow.'
      )
    `;
  });

  await env.SALES_REPORT_WORKFLOW.create({
    id: reportId,
    params: {
      envelope: createTenantEnvelope(tenant),
      tier: tenant.tier,
      reportId,
      year,
      startDate,
      endDate,
      requireConfirmation: false,
      requireManagerApproval: true,
    },
  });

  return {
    runId: reportId,
    reportId,
    year,
    status: "running",
    currentStep: "queued",
    message:
      "Sales report Workflow started. Poll get_report_status with runId to track progress and await manager approval.",
  };
}

export async function getReportStatus(
  env: Env,
  tenant: TenantContext,
  runId: string,
) {
  const row = await forTenant(env, tenant, async (tx) => {
    const rows = await tx<
      Array<{
        report_id: string;
        year: number;
        created_by_user_id: string;
        approved_by_user_id: string | null;
        status: string;
        current_step: string;
        summary_json: SalesReportSummary | null;
        error_message: string | null;
        created_at: string;
        updated_at: string;
        published_at: string | null;
      }>
    >`
      SELECT
        report_id,
        year,
        created_by_user_id,
        approved_by_user_id,
        status,
        current_step,
        summary_json,
        error_message,
        created_at::text AS created_at,
        updated_at::text AS updated_at,
        published_at::text AS published_at
      FROM reports
      WHERE org_id = ${tenant.orgId}
        AND report_id = ${runId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  if (!row) {
    throw new Error(`Report run "${runId}" not found for your company.`);
  }

  let workflowState: string | null = null;
  if (row.status === "running") {
    try {
      const instance = await env.SALES_REPORT_WORKFLOW.get(runId);
      const status = await Promise.race([
        instance.status(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      workflowState = status?.status ?? null;
    } catch {
      workflowState = null;
    }
  }

  const parsedSummary =
    typeof row.summary_json === "string"
      ? (JSON.parse(row.summary_json) as SalesReportSummary)
      : row.summary_json;

  return {
    runId: row.report_id,
    year: row.year,
    status: row.status,
    currentStep: row.current_step,
    workflowState,
    createdByUserId: row.created_by_user_id,
    approvedByUserId: row.approved_by_user_id,
    error: row.error_message,
    summary: parsedSummary,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
  };
}

export async function approveReport(
  env: Env,
  tenant: TenantContext,
  runId: string,
) {
  if (!isAdminRole(tenant.role)) {
    throw new Error(
      `Only a company admin or owner can approve reports (your role: "${tenant.role}").`,
    );
  }

  const existing = await forTenant(env, tenant, async (tx) => {
    const rows = await tx<Array<{ report_id: string; status: string }>>`
      SELECT report_id, status
      FROM reports
      WHERE org_id = ${tenant.orgId}
        AND report_id = ${runId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  });

  if (!existing) {
    throw new Error(`Report run "${runId}" not found for your company.`);
  }

  if (existing.status === "published") {
    return {
      runId,
      accepted: false,
      status: existing.status,
      message: `Report "${runId}" is already published.`,
    };
  }

  if (
    existing.status === "refused" ||
    existing.status === "failed" ||
    existing.status === "cancelled"
  ) {
    throw new Error(
      `Report "${runId}" cannot be approved because its status is "${existing.status}".`,
    );
  }

  const instance = await env.SALES_REPORT_WORKFLOW.get(runId);
  await instance.sendEvent({
    type: "report-approval",
    payload: {
      approverUserId: tenant.userId,
      approvedAt: new Date().toISOString(),
    } satisfies ApprovalEventPayload,
  });

  return {
    runId,
    accepted: true,
    message:
      "Approval event sent to Workflow. Poll get_report_status to confirm publication.",
  };
}
