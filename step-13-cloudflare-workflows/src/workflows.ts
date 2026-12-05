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
}

export interface ApprovalEventPayload {
  approverUserId: string;
  approvedAt: string;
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
              current_step = 'refused',
              approved_by_user_id = NULL,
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

  await forTenant(
    env,
    { orgId: params.envelope.orgId, tier: params.tier },
    async (tx) => {
      await tx`
        UPDATE reports
        SET status = 'published',
            current_step = 'published',
            approved_by_user_id = ${approverUserId},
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
): Promise<OrderLineRow[]> {
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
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

    await step.do("init-report", async () => {
      await forTenant(
        this.env,
        { orgId: envelope.orgId, tier },
        async (tx) => {
          await tx`
            INSERT INTO reports (
              org_id, report_id, year, created_by_user_id, status, current_step
            )
            VALUES (
              ${envelope.orgId}, ${reportId}, ${year}, ${envelope.userId},
              'running', 'reading-orders'
            )
            ON CONFLICT (org_id, report_id) DO UPDATE
            SET current_step = CASE
                  WHEN reports.status = 'running' THEN 'reading-orders'
                  ELSE reports.current_step
                END,
                updated_at = NOW()
          `;
        },
      );
    });

    const allLines: OrderLineRow[] = [];
    let page = 0;
    while (true) {
      const pageRows = await step.do(
        `fetch-orders-page-${page + 1}`,
        async () => {
          return await fetchOrderLinesPage(
            this.env,
            envelope.orgId,
            tier,
            year,
            page,
          );
        },
      );

      allLines.push(...pageRows);
      if (pageRows.length < PAGE_SIZE) {
        break;
      }
      page++;
    }

    const summary = await step.do("compute-report-summaries", async () => {
      return computeSalesSummary(year, allLines);
    });

    await step.do("save-draft-report", async () => {
      await forTenant(
        this.env,
        { orgId: envelope.orgId, tier },
        async (tx) => {
          await tx`
            UPDATE reports
            SET status = 'awaiting_approval',
                current_step = 'awaiting-approval',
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
                  current_step = 'approval-timeout',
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

  await forTenant(env, tenant, async (tx) => {
    await tx`
      INSERT INTO reports (
        org_id, report_id, year, created_by_user_id, status, current_step
      )
      VALUES (
        ${tenant.orgId}, ${reportId}, ${year}, ${tenant.userId}, 'running', 'queued'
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

  return {
    runId: row.report_id,
    year: row.year,
    status: row.status,
    currentStep: row.current_step,
    workflowState,
    createdByUserId: row.created_by_user_id,
    approvedByUserId: row.approved_by_user_id,
    error: row.error_message,
    summary: row.summary_json,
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

  if (existing.status === "refused" || existing.status === "failed") {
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

