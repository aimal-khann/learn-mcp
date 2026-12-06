import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { createAuth } from "./auth";
import type { Env } from "./env";
import {
  emitOrderEvents,
  type EventQueueMessage,
  type EventType,
  listRecentEvents,
  processEventQueueMessage,
  subscribeEvents,
} from "./events";
import {
  createCheckoutSession,
  enforcePlanAndUsage,
  getMyPlan,
  processStripeWebhook,
  signStripeWebhookPayload,
} from "./billing";
import { CompanyBilling } from "./company-billing";
import {
  KPI_DASHBOARD_HTML,
  ORDER_FORM_HTML,
  ORDERS_TABLE_HTML,
  PLAN_STATUS_HTML,
  SALES_CHART_HTML,
  TASK_STATUS_HTML,
} from "./generated-widgets";
import {
  bulkImportOrders,
  getImportStatus,
} from "./imports";
import {
  cancelTask,
  getTask,
  listTasks,
  startSalesReportTask,
  updateTask,
} from "./tasks";
import {
  approveReport,
  GenerateSalesReportWorkflow,
  getReportStatus,
  startSalesReport,
} from "./workflows";
import { renderConsentPage, renderLoginPage } from "./pages";
import { logToolCall } from "./observability";
import {
  checkToolAuthorization,
  recordAuditLog,
  requireDestructiveConfirmation,
  sanitizeErrorForClient,
  wrapUntrustedData,
} from "./security";
import {
  addPolicyDocument,
  findProducts,
  searchSalesPolicy,
} from "./retrieval";
import {
  COMPANY_PLAYBOOK_SKILL_URI,
  getSkillForTenant,
  listSkillsForTenant,
  MONTHLY_REVIEW_SKILL_URI,
  updateCompanyPlaybook,
} from "./skills";
import {
  createOrder,
  forTenant,
  getCompanySettings,
  getSalesSummary,
  listOrders,
  resolveTenantDatabase,
  updateCompanySettings,
} from "./sales";
import {
  authenticateMcpRequest,
  type TenantContext,
} from "./tenant";
import { getUserStateName, getUserStateStub, UserState } from "./user-state";

export { UserState };

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, DELETE, OPTIONS",
  );
  headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Accept, MCP-Protocol-Version",
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function forbiddenError(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `403 Forbidden: ${message}` }],
  };
}

async function checkWriteLimit(env: Env, tenant: TenantContext) {
  const stub = getUserStateStub(env, tenant);
  const res = await stub.checkWriteRateLimit();
  if (!res.allowed) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: `Rate limit exceeded: maximum ${res.limit} write-tool calls per minute per user. Please wait ${res.retryAfterSeconds} second(s) and try again.`,
        },
      ],
    };
  }
  return null;
}

const ORDERS_TABLE_URI = "ui://stockroom/orders-table.html";
const SALES_CHART_URI = "ui://stockroom/sales-chart.html";
const ORDER_FORM_URI = "ui://stockroom/order-form.html";
const TASK_STATUS_URI = "ui://stockroom/task-status.html";
const KPI_DASHBOARD_URI = "ui://stockroom/kpi-dashboard.html";
const PLAN_STATUS_URI = "ui://stockroom/plan-status.html";

function createServer(env: Env, tenant: TenantContext, baseUrl: string): McpServer {
  const server = new McpServer({
    name: "stockroom-mcp-apps",
    version: "0.9.0",
  });

  // Security wrapper: enforce per-tool scopes, audit log calls, and sanitize errors
  const rawRegisterTool = server.registerTool.bind(server);
  server.registerTool = ((
    name: string,
    config: Parameters<typeof rawRegisterTool>[1],
    handler: (...args: unknown[]) => Promise<{
      isError?: boolean;
      content?: Array<{ type: string; text?: string }>;
      [key: string]: unknown;
    }>,
  ) => {
    return rawRegisterTool(name, config, (async (...args: unknown[]) => {
      const startMs = performance.now();
      const quota = await enforcePlanAndUsage(env, tenant, name, baseUrl);
      if (!quota.allowed) {
        logToolCall(tenant, name, performance.now() - startMs, "denied", "QuotaExceeded");
        await recordAuditLog(env, tenant, name, "denied", { reason: "QuotaExceeded" });
        return quota.response;
      }
      const authz = checkToolAuthorization(tenant, name);
      if (!authz.ok) {
        logToolCall(tenant, name, performance.now() - startMs, "denied", "ForbiddenError");
        await recordAuditLog(env, tenant, name, "denied", {
          reason: authz.error,
        });
        return {
          isError: true,
          content: [{ type: "text", text: authz.error }],
        };
      }
      try {
        const result = await handler(...args);
        const firstText = result?.content?.[0]?.text ?? "";
        const outcome = result?.isError
          ? "error"
          : firstText.includes('"input_required"')
            ? "confirmation_required"
            : "allowed";
        logToolCall(
          tenant,
          name,
          performance.now() - startMs,
          outcome,
          result?.isError ? "ToolError" : undefined,
        );
        await recordAuditLog(env, tenant, name, outcome, {
          role: tenant.role,
        });
        return result;
      } catch (err) {
        const safeMsg = sanitizeErrorForClient(err);
        const errType = err instanceof Error ? err.name : "UnknownError";
        logToolCall(tenant, name, performance.now() - startMs, "error", errType);
        await recordAuditLog(env, tenant, name, "error", {
          message: safeMsg,
        });
        return {
          isError: true,
          content: [{ type: "text", text: safeMsg }],
        };
      }
    }) as Parameters<typeof rawRegisterTool>[2]);
  }) as typeof server.registerTool;

  const routeInfo = resolveTenantDatabase(env, tenant);

  server.registerResource(
    "orders_table_ui",
    ORDERS_TABLE_URI,
    {
      title: "Orders Table Widget",
      description: "Interactive paginated orders table with search and status filters.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: ORDERS_TABLE_URI,
          mimeType: "text/html;profile=mcp-app",
          text: ORDERS_TABLE_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "sales_chart_ui",
    SALES_CHART_URI,
    {
      title: "Sales Chart Widget",
      description: "Interactive revenue bar chart grouped by product, customer, or month.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: SALES_CHART_URI,
          mimeType: "text/html;profile=mcp-app",
          text: SALES_CHART_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "kpi_dashboard_ui",
    KPI_DASHBOARD_URI,
    {
      title: "Sales Executive KPI Dashboard Widget",
      description: "Executive KPI summary cards (revenue, order count, AOV, top product, top customer, threshold status) with drill-down actions.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: KPI_DASHBOARD_URI,
          mimeType: "text/html;profile=mcp-app",
          text: KPI_DASHBOARD_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "plan_status_ui",
    PLAN_STATUS_URI,
    {
      title: "Plan & Usage Status Widget",
      description: "Shows the company's current subscription plan, monthly call usage, and upgrade hint (no checkout inside the widget).",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: PLAN_STATUS_URI,
          mimeType: "text/html;profile=mcp-app",
          text: PLAN_STATUS_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "order_form_ui",
    ORDER_FORM_URI,
    {
      title: "Order Entry Form Widget",
      description: "Interactive order-entry form that calls create_order through the host.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: ORDER_FORM_URI,
          mimeType: "text/html;profile=mcp-app",
          text: ORDER_FORM_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "task_status_ui",
    TASK_STATUS_URI,
    {
      title: "Task Status Widget",
      description: "Live progress bar, input confirmation, cancellation, and finished report view for sales report tasks.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: TASK_STATUS_URI,
          mimeType: "text/html;profile=mcp-app",
          text: TASK_STATUS_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "monthly_sales_review_skill",
    MONTHLY_REVIEW_SKILL_URI,
    {
      title: "Monthly Sales Review Skill",
      description: "Shared procedural playbook for monthly sales reviews.",
      mimeType: "text/markdown",
    },
    async () => {
      const skill = await getSkillForTenant(env, tenant, "monthly-sales-review");
      return {
        contents: [
          {
            uri: MONTHLY_REVIEW_SKILL_URI,
            mimeType: "text/markdown",
            text: skill?.content ?? "",
          },
        ],
      };
    },
  );

  server.registerResource(
    "company_playbook_skill",
    COMPANY_PLAYBOOK_SKILL_URI,
    {
      title: "Company Playbook Skill",
      description: "Per-company targets, focus products, and sign-off rules (private).",
      mimeType: "text/markdown",
    },
    async () => {
      const skill = await getSkillForTenant(env, tenant, "company-playbook");
      return {
        contents: [
          {
            uri: COMPANY_PLAYBOOK_SKILL_URI,
            mimeType: "text/markdown",
            text: skill?.content ?? "",
          },
        ],
      };
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "List Orders (Interactive Table)",
      description:
        "Show an interactive paginated orders table for the signed-in user's company. Use this whenever the user asks to see, browse, or filter orders.",
      inputSchema: {
        customerId: z.string().max(64).optional(),
        productId: z.string().max(64).optional(),
        status: z.enum(["paid", "pending", "refunded"]).optional(),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        cursor: z.string().max(128).optional(),
        limit: z.number().int().min(1).max(25).optional(),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: ORDERS_TABLE_URI } },
    },
    async (args) => {
      const page = await forTenant(env, tenant, (tx) =>
        listOrders(tx, tenant.orgId, args),
      );
      const payload = {
        company: tenant.orgName,
        orgId: tenant.orgId,
        tier: tenant.tier,
        dbBinding: routeInfo.dbBinding,
        viaHyperdrive: routeInfo.viaHyperdrive,
        ...page,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get Sales Summary (Interactive Chart)",
      description:
        "Show an interactive sales chart and KPI summary grouped by product, customer, or month. Use this whenever the user asks for charts, analytics, top products, or monthly revenue.",
      inputSchema: {
        groupBy: z.enum(["month", "product", "customer"]),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: SALES_CHART_URI } },
    },
    async ({ groupBy }) => {
      const rows = await forTenant(env, tenant, (tx) =>
        getSalesSummary(tx, tenant.orgId, groupBy),
      );
      const payload = {
        company: tenant.orgName,
        orgId: tenant.orgId,
        tier: tenant.tier,
        dbBinding: routeInfo.dbBinding,
        groupBy,
        rows,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "get_sales_kpis",
    {
      title: "Get Executive Sales KPIs (Dashboard)",
      description:
        "Show the executive KPI dashboard widget (total revenue, paid order count, average order value, top product, top customer, and monthly threshold status) for the signed-in company. Use this when the user asks for KPIs, an executive overview, health check, or how sales are doing against the threshold.",
      inputSchema: {
        startDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Optional start date YYYY-MM-DD"),
        endDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Optional end date YYYY-MM-DD"),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: KPI_DASHBOARD_URI } },
    },
    async ({ startDate, endDate }) => {
      const kpis = await forTenant(env, tenant, async (tx) => {
        const [agg] = await tx<
          Array<{ order_count: number; total_revenue: number }>
        >`
          SELECT
            COUNT(DISTINCT o.order_id)::int AS order_count,
            COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS total_revenue
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = ${tenant.orgId}
            AND o.status = 'paid'
            ${startDate ? tx`AND o.order_date >= ${startDate}::date` : tx``}
            ${endDate ? tx`AND o.order_date <= ${endDate}::date` : tx``}
        `;
        const [topProd] = await tx<Array<{ name: string; revenue: number }>>`
          SELECT p.name, COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS revenue
          FROM order_items oi
          JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          WHERE o.org_id = ${tenant.orgId} AND o.status = 'paid'
          GROUP BY p.name
          ORDER BY revenue DESC
          LIMIT 1
        `;
        const [topCust] = await tx<Array<{ name: string; revenue: number }>>`
          SELECT c.name, COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS revenue
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
          WHERE o.org_id = ${tenant.orgId} AND o.status = 'paid'
          GROUP BY c.name
          ORDER BY revenue DESC
          LIMIT 1
        `;
        const [settings] = await tx<
          Array<{ currency: string; sales_threshold: number }>
        >`
          SELECT currency, sales_threshold::float8 AS sales_threshold
          FROM company_settings
          WHERE org_id = ${tenant.orgId}
          LIMIT 1
        `;
        const orderCount = Number(agg?.order_count ?? 0);
        const totalRevenue = Math.round(Number(agg?.total_revenue ?? 0) * 100) / 100;
        const avgOrderValue =
          orderCount > 0 ? Math.round((totalRevenue / orderCount) * 100) / 100 : 0;
        const salesThreshold = Number(settings?.sales_threshold ?? 1000);
        return {
          company: tenant.orgName,
          orgId: tenant.orgId,
          periodLabel:
            startDate || endDate
              ? `${startDate ?? "..."} to ${endDate ?? "..."}`
              : "All-time paid sales",
          currency: settings?.currency ?? "USD",
          totalRevenue,
          orderCount,
          avgOrderValue,
          salesThreshold,
          thresholdReached: totalRevenue >= salesThreshold,
          topProduct: topProd
            ? { name: topProd.name, revenue: Number(topProd.revenue) }
            : null,
          topCustomer: topCust
            ? { name: topCust.name, revenue: Number(topCust.revenue) }
            : null,
        };
      });
      return {
        content: [{ type: "text", text: JSON.stringify(kpis, null, 2) }],
        structuredContent: kpis,
      };
    },
  );

  server.registerTool(
    "open_order_form",
    {
      title: "Open New Order Form",
      description:
        "Open an interactive order-entry form pre-loaded with the active company's customers and products. Use this when the user asks for a form or wants to place a new order interactively.",
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: ORDER_FORM_URI } },
    },
    async () => {
      const catalog = await forTenant(env, tenant, async (tx) => {
        const customers = await tx`
          SELECT customer_id, name, city
          FROM customers WHERE org_id = ${tenant.orgId}
          ORDER BY name ASC
        `;
        const products = await tx`
          SELECT product_id, name, catalog_price::float AS catalog_price
          FROM products WHERE org_id = ${tenant.orgId} AND active = true
          ORDER BY name ASC
        `;
        return { customers, products };
      });
      const payload = {
        company: tenant.orgName,
        orgId: tenant.orgId,
        ...catalog,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create Order",
      description:
        "Create a new order and its line items in one atomic transaction for the signed-in user's active company. Also callable directly from the Order Form widget.",
      inputSchema: {
        customerId: z.string().min(1).max(64),
        orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        status: z.enum(["paid", "pending"]).optional(),
        items: z
          .array(
            z.object({
              productId: z.string().min(1).max(64),
              quantity: z.number().int().min(1).max(10_000),
            }),
          )
          .min(1)
          .max(20),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      _meta: { ui: { resourceUri: ORDER_FORM_URI } },
    },
    async (args) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      try {
        const created = await forTenant(env, tenant, (tx) =>
          createOrder(tx, tenant.orgId, args),
        );
        const emittedEvents = await emitOrderEvents(env, tenant, {
          orderId: created.orderId,
          orderDate: created.orderDate,
          customerName: String(created.customer?.name ?? args.customerId),
          total: created.totalAmount,
        }).catch(() => []);
        const payload = {
          company: tenant.orgName,
          orgId: tenant.orgId,
          tier: tenant.tier,
          dbBinding: routeInfo.dbBinding,
          created,
          emittedEvents,
        };
        return {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          structuredContent: payload,
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to create order.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "list_my_companies",
    {
      title: "List My Companies",
      description:
        "List all companies the signed-in user belongs to, their role in each, and which company is active for this token. To work in a different company, disconnect and reconnect in your MCP client.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const rows = await env.AUTH_DB.prepare(
        `SELECT o.id AS orgId, o.name, o.slug, m.role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ?
         ORDER BY m.createdAt ASC`,
      )
        .bind(tenant.userId)
        .all<{ orgId: string; name: string; slug: string; role: string }>();

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                activeOrgId: tenant.orgId,
                activeOrgName: tenant.orgName,
                activeRole: tenant.role,
                activeTier: tenant.tier,
                companies: rows.results ?? [],
                note: "A token speaks for one company for its whole life. Reconnect to switch companies.",
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_company_settings",
    {
      title: "Get Company Settings",
      description:
        "Read the active company's settings (currency, fiscal year start month, sales threshold), cached in Workers KV under org:<orgId>:settings.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const settings = await getCompanySettings(env, tenant);
      return {
        content: [{ type: "text", text: JSON.stringify(settings, null, 2) }],
      };
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      title: "Update Company Settings (Admin Only)",
      description:
        "Update currency, fiscal year start month (1-12), or sales threshold for the active company. Requires the admin role.",
      inputSchema: {
        currency: z.string().min(3).max(6).optional(),
        fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
        salesThreshold: z.number().min(0).max(10_000_000).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      if (tenant.role !== "admin") {
        return forbiddenError(
          "Only company admins can update company settings.",
        );
      }
      const updated = await updateCompanySettings(env, tenant, args);
      return {
        content: [{ type: "text", text: JSON.stringify(updated, null, 2) }],
      };
    },
  );

  server.registerTool(
    "invite_member",
    {
      title: "Invite Company Member (Admin Only)",
      description:
        "Invite a user by email to the active company with role 'member' or 'admin'. Requires the admin role.",
      inputSchema: {
        email: z.string().email(),
        role: z.enum(["member", "admin"]).default("member"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ email, role }) => {
      if (tenant.role !== "admin") {
        return forbiddenError("Only company admins can invite members.");
      }

      const normalizedEmail = email.trim().toLowerCase();
      const existingUser = await env.AUTH_DB.prepare(
        `SELECT id, name, email FROM user WHERE lower(email) = ? LIMIT 1`,
      )
        .bind(normalizedEmail)
        .first<{ id: string; name: string; email: string }>();

      if (existingUser) {
        const existingMember = await env.AUTH_DB.prepare(
          `SELECT id FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
        )
          .bind(tenant.orgId, existingUser.id)
          .first<{ id: string }>();

        if (existingMember) {
          await env.AUTH_DB.prepare(
            `UPDATE member SET role = ? WHERE id = ?`,
          )
            .bind(role, existingMember.id)
            .run();
        } else {
          await env.AUTH_DB.prepare(
            `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
          )
            .bind(
              `mem_${crypto.randomUUID().slice(0, 12)}`,
              tenant.orgId,
              existingUser.id,
              role,
              Date.now(),
            )
            .run();
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  status: "added",
                  orgId: tenant.orgId,
                  email: existingUser.email,
                  role,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const inviteId = `inv_${crypto.randomUUID().slice(0, 12)}`;
      await env.AUTH_DB.prepare(
        `INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, inviterId, createdAt)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
        .bind(
          inviteId,
          tenant.orgId,
          normalizedEmail,
          role,
          Date.now() + 7 * 24 * 3600_000,
          tenant.userId,
          Date.now(),
        )
        .run();

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                status: "invited",
                invitationId: inviteId,
                orgId: tenant.orgId,
                email: normalizedEmail,
                role,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "remove_member",
    {
      title: "Remove Company Member (Admin Only)",
      description:
        "Remove a member from the active company by userId or email. The removed user loses MCP access on their very next request. Requires the admin role.",
      inputSchema: {
        userId: z.string().min(1).max(64).optional(),
        email: z.string().email().optional(),
        confirmationToken: z.string().min(10).max(1024).optional(),
        confirmationText: z.string().min(1).max(120).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ userId, email, confirmationToken, confirmationText }) => {
      if (tenant.role !== "admin" && tenant.role !== "owner") {
        return forbiddenError("Only company admins can remove members.");
      }
      if (!userId && !email) {
        return {
          isError: true,
          content: [
            { type: "text", text: "Provide either userId or email to remove." },
          ],
        };
      }

      const confirm = await requireDestructiveConfirmation(env, tenant, {
        toolName: "remove_member",
        args: { userId: userId ?? null, email: email ?? null },
        requiredPhrase: "REMOVE",
        summary: `Remove member "${email ?? userId}" from ${tenant.orgName}.`,
        confirmationToken,
        confirmationText,
      });
      if (!confirm.confirmed) return confirm.response;

      let targetUserId = userId ?? null;
      if (!targetUserId && email) {
        const u = await env.AUTH_DB.prepare(
          `SELECT id FROM user WHERE lower(email) = ? LIMIT 1`,
        )
          .bind(email.trim().toLowerCase())
          .first<{ id: string }>();
        targetUserId = u?.id ?? null;
      }

      if (!targetUserId) {
        return {
          isError: true,
          content: [{ type: "text", text: "Member not found." }],
        };
      }
      if (targetUserId === tenant.userId) {
        return {
          isError: true,
          content: [
            { type: "text", text: "Admins cannot remove themselves." },
          ],
        };
      }

      const res = await env.AUTH_DB.prepare(
        `DELETE FROM member WHERE organizationId = ? AND userId = ?`,
      )
        .bind(tenant.orgId, targetUserId)
        .run();

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                removed: (res.meta.changes ?? 0) > 0,
                orgId: tenant.orgId,
                targetUserId,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "search_sales_policy",
    {
      title: "Search Sales Policy (Semantic)",
      description:
        "Search the active company's sales policy documents (discounts, returns, credit terms) by meaning using pgvector. Always cite the returned documentId and lineNumber. If abstained is true, tell the user clearly that the company's policies do not cover the question.",
      inputSchema: {
        query: z.string().min(2).max(500).describe("The policy question in natural language"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => {
      const result = await forTenant(env, tenant, (tx) =>
        searchSalesPolicy(tx, env, tenant.orgId, query),
      );
      const hardenedPassages = result.passages.map((p: Record<string, unknown>) => ({
        ...p,
        content: wrapUntrustedData(
          `policy:${String(p.document_id ?? p.documentId ?? "unknown")}:line:${String(p.line_number ?? p.lineNumber ?? 0)}`,
          String(p.content ?? ""),
        ),
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: tenant.orgName,
                orgId: tenant.orgId,
                ...result,
                passages: hardenedPassages,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "find_products",
    {
      title: "Find Products by Meaning",
      description:
        "Search the active company's product catalog by meaning (e.g. 'something for cafes' or 'staple rice for restaurants') using pgvector embeddings.",
      inputSchema: {
        query: z.string().min(2).max(300).describe("Product need or description"),
        limit: z.number().int().min(1).max(10).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => {
      const products = await forTenant(env, tenant, (tx) =>
        findProducts(tx, env, tenant.orgId, query, limit ?? 5),
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: tenant.orgName,
                orgId: tenant.orgId,
                query,
                products,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "add_policy_document",
    {
      title: "Add or Update Policy Document (Admin Only)",
      description:
        "Split a policy document into one passage per line, embed it with Workers AI bge-m3, and replace any previous version for the active company in one transaction. Requires the admin role.",
      inputSchema: {
        documentId: z
          .string()
          .min(2)
          .max(64)
          .regex(/^[a-z0-9-]+$/)
          .describe("Slug ID like 'shipping-policy'"),
        title: z.string().min(2).max(120),
        content: z.string().min(5).max(20_000).describe("One rule per line"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ documentId, title, content }) => {
      if (tenant.role !== "admin") {
        return forbiddenError("Only company admins can add policy documents.");
      }
      try {
        const res = await forTenant(
          env,
          tenant,
          (tx) =>
            addPolicyDocument(tx, env, tenant.orgId, documentId, title, content),
          { seedIfEmpty: false },
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { company: tenant.orgName, orgId: tenant.orgId, ...res },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to add policy document.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "list_skills",
    {
      title: "List Available Skills",
      description:
        "List the server's packaged skills (such as monthly-sales-review and the signed-in company's private company-playbook).",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const listed = await listSkillsForTenant(env, tenant);
      return {
        content: [{ type: "text", text: JSON.stringify(listed, null, 2) }],
      };
    },
  );

  server.registerTool(
    "get_skill",
    {
      title: "Load Skill Instructions",
      description:
        "Load the full markdown instructions and quoted company data for a skill by name ('monthly-sales-review' or 'company-playbook').",
      inputSchema: {
        name: z.enum(["monthly-sales-review", "company-playbook"]),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => {
      const skill = await getSkillForTenant(env, tenant, name);
      if (!skill) {
        return {
          isError: true,
          content: [{ type: "text", text: `Skill not found: ${name}` }],
        };
      }
      return {
        content: [{ type: "text", text: skill.content }],
      };
    },
  );

  server.registerTool(
    "update_company_playbook",
    {
      title: "Update Company Playbook (Admin Only)",
      description:
        "Update the active company's monthly sales target, focus product terms, and sign-off steps stored in Neon and surfaced in the private company-playbook skill. Requires the admin role.",
      inputSchema: {
        monthlyTarget: z.number().min(0).max(100_000_000).optional(),
        focusProductTerms: z.string().min(1).max(240).optional(),
        signoffSteps: z.string().min(1).max(300).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      if (tenant.role !== "admin") {
        return forbiddenError(
          "Only company admins can update the company playbook.",
        );
      }
      const updated = await updateCompanyPlaybook(env, tenant, args);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                company: tenant.orgName,
                orgId: tenant.orgId,
                ...updated,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "add_to_draft",
    {
      title: "Add to Draft Order",
      description:
        "Save or append customer, date, status, or line items to the signed-in user's strongly consistent Durable Object draft order (survives across chat turns, auto-expires after 24 hours of inactivity).",
      inputSchema: {
        customerId: z.string().min(1).max(64).optional(),
        orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        status: z.enum(["paid", "pending"]).optional(),
        items: z
          .array(
            z.object({
              productId: z.string().min(1).max(64),
              quantity: z.number().int().min(1).max(10_000),
            }),
          )
          .max(20)
          .optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      const stub = getUserStateStub(env, tenant);
      const draft = await stub.addToDraft(args);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                objectName: getUserStateName(tenant),
                draft,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "view_draft",
    {
      title: "View Draft Order",
      description:
        "Inspect the signed-in user's current draft order stored in their UserState Durable Object.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const stub = getUserStateStub(env, tenant);
      const draft = await stub.viewDraft();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                objectName: getUserStateName(tenant),
                draft,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "clear_draft",
    {
      title: "Clear Draft Order",
      description:
        "Discard the signed-in user's current draft order from their UserState Durable Object. Requires confirmation.",
      inputSchema: {
        confirmationToken: z.string().min(10).max(1024).optional(),
        confirmationText: z.string().min(1).max(120).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ confirmationToken, confirmationText }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      const confirm = await requireDestructiveConfirmation(env, tenant, {
        toolName: "clear_draft",
        args: {},
        requiredPhrase: "CLEAR",
        summary: "Discard your current draft order.",
        confirmationToken,
        confirmationText,
      });
      if (!confirm.confirmed) return confirm.response;
      const stub = getUserStateStub(env, tenant);
      const res = await stub.clearDraft();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { objectName: getUserStateName(tenant), ...res },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "submit_draft",
    {
      title: "Submit Draft Order",
      description:
        "Validate the signed-in user's draft order, create the real order in Neon Postgres inside a transaction, and clear the draft only after the order is saved.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async () => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      const stub = getUserStateStub(env, tenant);
      const draft = await stub.viewDraft();
      if (!draft || !draft.customerId || draft.items.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Draft order is incomplete. Provide a customerId and at least one item with add_to_draft before submitting.",
            },
          ],
        };
      }
      try {
        const created = await forTenant(env, tenant, (tx) =>
          createOrder(tx, tenant.orgId, {
            customerId: draft.customerId!,
            orderDate: draft.orderDate,
            status: draft.status,
            items: draft.items,
          }),
        );
        await stub.clearDraft();
        const emittedEvents = await emitOrderEvents(env, tenant, {
          orderId: created.orderId,
          orderDate: created.orderDate,
          customerName: String(created.customer?.name ?? draft.customerId),
          total: created.totalAmount,
        }).catch(() => []);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  company: tenant.orgName,
                  orgId: tenant.orgId,
                  draftCleared: true,
                  created,
                  emittedEvents,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to submit draft.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "bulk_import_orders",
    {
      title: "Bulk Import Orders (Queued)",
      description:
        "Queue a CSV of orders (header: customer_id,order_date,status,product_id,quantity) for background processing in batches via Cloudflare Queues. Returns an importId immediately.",
      inputSchema: {
        csv: z.string().min(10).max(50_000).describe("CSV text with header customer_id,order_date,status,product_id,quantity"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ csv }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      try {
        const queued = await bulkImportOrders(env, tenant, csv);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { company: tenant.orgName, orgId: tenant.orgId, ...queued },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to queue import.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Get Bulk Import Status",
      description:
        "Check progress, completed rows, and summarized row errors for a queued bulk order import by importId.",
      inputSchema: {
        importId: z.string().min(4).max(64),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ importId }) => {
      try {
        const status = await getImportStatus(env, tenant, importId);
        return {
          content: [{ type: "text", text: JSON.stringify(status, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Import not found.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "start_sales_report",
    {
      title: "Start Year-End Sales Report",
      description:
        "Start a durable Cloudflare Workflow (generate_sales_report) to build a year-end sales report in pages for the signed-in user's company. Returns a runId immediately.",
      inputSchema: {
        year: z
          .number()
          .int()
          .min(2000)
          .max(2100)
          .default(2025)
          .describe("Calendar year to summarize (e.g. 2025)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ year }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      try {
        const started = await startSalesReport(env, tenant, year);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { company: tenant.orgName, orgId: tenant.orgId, ...started },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                err instanceof Error
                  ? err.message
                  : "Failed to start sales report Workflow.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "get_report_status",
    {
      title: "Get Sales Report Status",
      description:
        "Check the current step, status (running, awaiting_approval, published, refused), any error, and summary of a generate_sales_report Workflow run by runId.",
      inputSchema: {
        runId: z.string().min(4).max(80),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ runId }) => {
      try {
        const status = await getReportStatus(env, tenant, runId);
        return {
          content: [{ type: "text", text: JSON.stringify(status, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                err instanceof Error ? err.message : "Report run not found.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "approve_report",
    {
      title: "Approve Sales Report",
      description:
        "Send a manager approval event to a waiting generate_sales_report Workflow run. Admin/owner only; the Workflow re-checks authority in the database right before publishing.",
      inputSchema: {
        runId: z.string().min(4).max(80),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ runId }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      try {
        const result = await approveReport(env, tenant, runId);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                err instanceof Error
                  ? err.message
                  : "Failed to approve report.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "generate_sales_report",
    {
      title: "Generate Sales Report (Task)",
      description:
        "Start a task-backed Cloudflare Workflow to generate a sales report for a year or custom date range. Ranges over 12 months pause in input_required for user confirmation. Returns a task handle immediately.",
      inputSchema: {
        year: z.number().int().min(2000).max(2100).default(2025),
        startDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Optional YYYY-MM-DD start date"),
        endDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Optional YYYY-MM-DD end date (ranges > 366 days require confirmation)"),
        confirmationToken: z.string().min(10).max(1024).optional(),
        confirmationText: z.string().min(1).max(120).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      _meta: {
        ui: { resourceUri: TASK_STATUS_URI },
      },
    },
    async (args) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      const confirm = await requireDestructiveConfirmation(env, tenant, {
        toolName: "generate_sales_report",
        args: { year: args.year, startDate: args.startDate ?? null, endDate: args.endDate ?? null },
        requiredPhrase: "CONFIRM",
        summary: `Starting a sales report task uses 5 calls of your monthly plan quota for ${tenant.orgName}.`,
        confirmationToken: args.confirmationToken,
        confirmationText: args.confirmationText,
      });
      if (!confirm.confirmed) return confirm.response;
      try {
        const task = await startSalesReportTask(env, tenant, args);
        return {
          structuredContent: task as unknown as Record<string, unknown>,
          content: [{ type: "text", text: JSON.stringify(task, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to start task.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "get_task_status",
    {
      title: "Get Task Status",
      description:
        "Inspect progress, input_required prompts, or the completed report for a sales report taskId (or use standard MCP tasks/get).",
      inputSchema: {
        taskId: z.string().min(4).max(80),
      },
      annotations: { readOnlyHint: true },
      _meta: {
        ui: { resourceUri: TASK_STATUS_URI },
      },
    },
    async ({ taskId }) => {
      try {
        const task = await getTask(env, tenant, taskId);
        return {
          structuredContent: task as unknown as Record<string, unknown>,
          content: [{ type: "text", text: JSON.stringify(task, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Task not found.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "confirm_task",
    {
      title: "Confirm Large Report Task",
      description:
        "Answer an input_required confirmation prompt for a multi-year sales report task (or use standard MCP tasks/update).",
      inputSchema: {
        taskId: z.string().min(4).max(80),
        confirm: z.boolean(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      _meta: {
        ui: { resourceUri: TASK_STATUS_URI },
      },
    },
    async ({ taskId, confirm }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      try {
        const task = await updateTask(env, tenant, taskId, confirm);
        return {
          structuredContent: task as unknown as Record<string, unknown>,
          content: [{ type: "text", text: JSON.stringify(task, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to update task.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "cancel_task",
    {
      title: "Cancel Sales Report Task",
      description:
        "Cancel a running or waiting sales report task and terminate its Cloudflare Workflow instance (or use standard MCP tasks/cancel).",
      inputSchema: {
        taskId: z.string().min(4).max(80),
        confirmationToken: z.string().min(10).max(1024).optional(),
        confirmationText: z.string().min(1).max(120).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      _meta: {
        ui: { resourceUri: TASK_STATUS_URI },
      },
    },
    async ({ taskId, confirmationToken, confirmationText }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      const confirm = await requireDestructiveConfirmation(env, tenant, {
        toolName: "cancel_task",
        args: { taskId },
        requiredPhrase: taskId,
        summary: `Terminate running sales report task "${taskId}".`,
        confirmationToken,
        confirmationText,
      });
      if (!confirm.confirmed) return confirm.response;
      try {
        const task = await cancelTask(env, tenant, taskId);
        return {
          structuredContent: task as unknown as Record<string, unknown>,
          content: [{ type: "text", text: JSON.stringify(task, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Failed to cancel task.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "subscribe_events",
    {
      title: "Subscribe to Business Events",
      description:
        "Subscribe the signed-in user to order.created and/or sales.threshold_reached events for their company (stored in UserState Durable Object + Neon, optionally with a webhook URL).",
      inputSchema: {
        eventTypes: z
          .array(z.enum(["order.created", "sales.threshold_reached"]))
          .min(1)
          .default(["order.created", "sales.threshold_reached"]),
        webhookUrl: z.string().url().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ eventTypes, webhookUrl }) => {
      const limited = await checkWriteLimit(env, tenant);
      if (limited) return limited;
      const sub = await subscribeEvents(
        env,
        tenant,
        eventTypes as EventType[],
        webhookUrl ?? null,
      );
      return {
        content: [{ type: "text", text: JSON.stringify(sub, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_recent_events",
    {
      title: "List Recent Events (Fallback)",
      description:
        "Return recent order.created and sales.threshold_reached events for the signed-in user's company, with suggested next actions (such as starting a report task or opening a widget).",
      inputSchema: {
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      const res = await listRecentEvents(env, tenant, limit);
      const hardenedEvents = res.events.map((evt) => ({
        ...evt,
        untrustedSummary: wrapUntrustedData(
          `event:${evt.eventId}`,
          JSON.stringify(evt.payload),
        ),
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ ...res, events: hardenedEvents }, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_my_plan",
    {
      title: "Get My Plan & Usage",
      description:
        "Show the signed-in company's current billing plan (Free, Pro, or Ultra), monthly tool-call usage, and upgrade options (Pro $29/mo for 1,000 credits, Ultra $99/mo for 5,000 credits).",
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: PLAN_STATUS_URI } },
    },
    async () => {
      const plan = await getMyPlan(env, tenant, baseUrl);
      return {
        content: [{ type: "text", text: JSON.stringify(plan, null, 2) }],
        structuredContent: plan,
      };
    },
  );

  server.registerTool(
    "upgrade_plan",
    {
      title: "Upgrade Company Plan (Admin Only)",
      description:
        "Create a Stripe Test-Mode Checkout session for the signed-in company (owner/admin only) for either 'pro' ($29/mo, 1,000 credits) or 'ultra' ($99/mo, 5,000 credits) and return a URL-mode elicitation link that opens Stripe Checkout outside the chat.",
      inputSchema: {
        planId: z.enum(["pro", "ultra"]).default("pro"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ planId }) => {
      const session = await createCheckoutSession(env, tenant, planId, baseUrl);
      if (!session.ok) {
        return forbiddenError(session.error);
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                status: "input_required",
                elicitation: {
                  mode: "url",
                  elicitationId: session.sessionId,
                  url: session.checkoutUrl,
                  message: `Complete your ${planId.toUpperCase()} plan upgrade on Stripe Checkout outside the chat.`,
                },
                checkoutUrl: session.checkoutUrl,
                sessionId: session.sessionId,
                mode: session.mode,
                fallbackInstructions: `Open this URL in your browser to complete the test-mode upgrade: ${session.checkoutUrl}`,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (request.method === "OPTIONS") {
      return withCors(new Response(null, { status: 204 }));
    }

    const url = new URL(request.url);
    const baseUrl = env.BETTER_AUTH_URL || url.origin;

    if (url.pathname === "/healthz") {
      return withCors(
        Response.json({
          ok: true,
          step: "07-multi-tenancy",
          sharedHyperdrive: Boolean(env.HYPERDRIVE),
          enterpriseHyperdrive: Boolean(env.HYPERDRIVE_ENTERPRISE),
        }),
      );
    }

    if (
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return withCors(
        Response.json({
          resource: `${baseUrl}/mcp`,
          authorization_servers: [`${baseUrl}/api/auth`],
          bearer_methods_supported: ["header"],
          scopes_supported: ["openid", "profile", "email", "offline_access"],
        }),
      );
    }

    if (
      url.pathname === "/.well-known/oauth-authorization-server" ||
      url.pathname === "/.well-known/oauth-authorization-server/api/auth"
    ) {
      const auth = createAuth(env, url.origin);
      const res = await oauthProviderAuthServerMetadata(auth)(request);
      return withCors(res);
    }

    if (
      url.pathname === "/.well-known/openid-configuration" ||
      url.pathname === "/.well-known/openid-configuration/api/auth" ||
      url.pathname === "/api/auth/.well-known/openid-configuration"
    ) {
      const auth = createAuth(env, url.origin);
      const res = await oauthProviderOpenIdConfigMetadata(auth)(request);
      return withCors(res);
    }

    if (url.pathname === "/login") {
      return new Response(renderLoginPage(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    if (url.pathname === "/consent") {
      const scopes = url.searchParams.get("scope") ?? "openid profile email";
      return new Response(renderConsentPage(scopes), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    if (url.pathname === "/webhooks/stripe" && request.method === "POST") {
      const rawBody = await request.text();
      const sig = request.headers.get("stripe-signature");
      const res = await processStripeWebhook(env, rawBody, sig);
      return withCors(Response.json(res.body, { status: res.status }));
    }

    if (url.pathname === "/test-checkout") {
      const sessionId = url.searchParams.get("session_id") ?? "";
      const planId = url.searchParams.get("plan") ?? "pro";
      const success = url.searchParams.get("success") === "1";
      const canceled = url.searchParams.get("canceled") === "1";

      if (request.method === "POST" && sessionId) {
        const eventBody = JSON.stringify({
          id: `evt_sim_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          type: "checkout.session.completed",
          created: Math.floor(Date.now() / 1000),
          data: {
            object: {
              id: sessionId,
              customer: `cus_sim_${sessionId.slice(-8)}`,
              subscription: `sub_sim_${sessionId.slice(-8)}`,
            },
          },
        });
        const sig = await signStripeWebhookPayload(
          eventBody,
          env.STRIPE_WEBHOOK_SECRET || "",
        );
        const result = await processStripeWebhook(env, eventBody, sig);
        return new Response(
          `<!doctype html><html><body style="font-family:sans-serif;max-width:520px;margin:48px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px"><h2>Test-Mode Upgrade Complete</h2><p>Plan updated to <strong>${planId.toUpperCase()}</strong> via signed webhook.</p><pre style="background:#f8fafc;padding:12px;border-radius:8px;overflow:auto">${JSON.stringify(result.body, null, 2)}</pre><p>You can now return to Claude or ChatGPT and run <code>get_my_plan</code>.</p></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }

      if (success || canceled) {
        return new Response(
          `<!doctype html><html><body style="font-family:sans-serif;max-width:520px;margin:48px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px"><h2>${success ? "Payment Complete" : "Checkout Canceled"}</h2><p>Return to Claude or ChatGPT and run <code>get_my_plan</code> to see your current plan.</p></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }

      return new Response(
        `<!doctype html><html><body style="font-family:sans-serif;max-width:520px;margin:48px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px"><h2>Stripe Test-Mode Checkout</h2><p>Upgrading to <strong>${planId.toUpperCase()}</strong> (Session: <code>${sessionId}</code>)</p><p>Test Card: <code>4242 4242 4242 4242</code> · No real charge</p><form method="POST"><button type="submit" style="padding:10px 18px;background:#0f172a;color:#fff;border:0;border-radius:8px;font-weight:600;cursor:pointer">Pay with Test Card (4242)</button></form></body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }

    if (url.pathname.startsWith("/api/auth/")) {
      const auth = createAuth(env, url.origin);
      const res = await auth.handler(request);
      return withCors(res);
    }

    if (url.pathname === "/mcp") {
      const authResult = await authenticateMcpRequest(request, env, baseUrl);

      if (!authResult.ok) {
        const headers: Record<string, string> = {
          "content-type": "application/json",
        };
        if (authResult.wwwAuthenticate) {
          headers["www-authenticate"] = authResult.wwwAuthenticate;
        }
        return withCors(
          new Response(JSON.stringify({ error: authResult.error }), {
            status: authResult.status,
            headers,
          }),
        );
      }

      if (request.method === "POST") {
        const cloned = request.clone();
        const rpc = (await cloned.json().catch(() => null)) as {
          jsonrpc?: string;
          id?: string | number | null;
          method?: string;
          params?: Record<string, unknown>;
        } | null;

        const jsonRpcResponse = (body: Record<string, unknown>) =>
          withCors(
            new Response(JSON.stringify(body), {
              status: 200,
              headers: {
                "content-type": "application/json",
                "cache-control": "private, no-store",
              },
            }),
          );

        if (rpc?.method === "tasks/get") {
          try {
            const taskId = String(rpc.params?.taskId ?? "");
            const task = await getTask(env, authResult.tenant, taskId);
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              result: task,
            });
          } catch (err) {
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              error: {
                code: -32602,
                message: err instanceof Error ? err.message : "Task not found.",
              },
            });
          }
        }

        if (rpc?.method === "tasks/cancel") {
          try {
            const taskId = String(rpc.params?.taskId ?? "");
            const task = await cancelTask(env, authResult.tenant, taskId);
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              result: task,
            });
          } catch (err) {
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              error: {
                code: -32602,
                message: err instanceof Error ? err.message : "Task not found.",
              },
            });
          }
        }

        if (rpc?.method === "tasks/update") {
          try {
            const taskId = String(rpc.params?.taskId ?? "");
            const responses = rpc.params?.inputResponses as
              | Array<{ content?: { confirm?: boolean } }>
              | undefined;
            const confirmed =
              typeof rpc.params?.confirm === "boolean"
                ? rpc.params.confirm
                : Boolean(responses?.[0]?.content?.confirm);
            const task = await updateTask(
              env,
              authResult.tenant,
              taskId,
              confirmed,
            );
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              result: task,
            });
          } catch (err) {
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              error: {
                code: -32602,
                message: err instanceof Error ? err.message : "Failed to update task.",
              },
            });
          }
        }

        if (rpc?.method === "tasks/list") {
          const tasks = await listTasks(env, authResult.tenant);
          return jsonRpcResponse({
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            result: { tasks },
          });
        }

        if (rpc?.method === "tasks/result") {
          try {
            const taskId = String(rpc.params?.taskId ?? "");
            const task = await getTask(env, authResult.tenant, taskId);
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              result: {
                structuredContent: task,
                content: [
                  {
                    type: "text",
                    text: JSON.stringify(task.summary ?? task, null, 2),
                  },
                ],
              },
            });
          } catch (err) {
            return jsonRpcResponse({
              jsonrpc: "2.0",
              id: rpc.id ?? null,
              error: {
                code: -32602,
                message: err instanceof Error ? err.message : "Task not found.",
              },
            });
          }
        }

        if (rpc?.method === "events/subscribe") {
          const rawTypes = Array.isArray(rpc.params?.eventTypes)
            ? (rpc.params.eventTypes as EventType[])
            : (["order.created", "sales.threshold_reached"] as EventType[]);
          const webhookUrl =
            typeof rpc.params?.webhookUrl === "string"
              ? rpc.params.webhookUrl
              : null;
          const sub = await subscribeEvents(
            env,
            authResult.tenant,
            rawTypes,
            webhookUrl,
          );
          return jsonRpcResponse({
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            result: sub,
          });
        }

        if (rpc?.method === "events/unsubscribe") {
          const sub = await subscribeEvents(env, authResult.tenant, [], null);
          return jsonRpcResponse({
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            result: sub,
          });
        }

        if (rpc?.method === "events/poll" || rpc?.method === "events/list") {
          const limit =
            typeof rpc.params?.limit === "number" ? rpc.params.limit : 20;
          const res = await listRecentEvents(env, authResult.tenant, limit);
          return jsonRpcResponse({
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            result: res,
          });
        }

        if (rpc?.method === "skills/list") {
          const listed = await listSkillsForTenant(env, authResult.tenant);
          return withCors(
            new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: rpc.id ?? null,
                result: listed,
              }),
              {
                status: 200,
                headers: {
                  "content-type": "application/json",
                  "cache-control": "private, no-store",
                },
              },
            ),
          );
        }

        if (rpc?.method === "skills/get") {
          const name = String(rpc.params?.name ?? "");
          const skill = await getSkillForTenant(env, authResult.tenant, name);
          if (!skill) {
            return withCors(
              new Response(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: rpc.id ?? null,
                  error: { code: -32602, message: `Skill not found: ${name}` },
                }),
                {
                  status: 200,
                  headers: {
                    "content-type": "application/json",
                    "cache-control": "private, no-store",
                  },
                },
              ),
            );
          }
          return withCors(
            new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: rpc.id ?? null,
                result: {
                  skill,
                  cacheScope: skill.cacheScope,
                },
              }),
              {
                status: 200,
                headers: {
                  "content-type": "application/json",
                  "cache-control": "private, no-store",
                },
              },
            ),
          );
        }
      }

      const mcpHandler = createMcpHandler(
        () => createServer(env, authResult.tenant, baseUrl),
        { route: "/mcp" },
      );

      const res = await mcpHandler(request, env, ctx);
      return withCors(res);
    }

    return withCors(
      Response.json({ error: "Not found" }, { status: 404 }),
    );
  },

  async queue(
    batch: MessageBatch<EventQueueMessage>,
    env: Env,
  ): Promise<void> {
    for (const msg of batch.messages) {
      try {
        await processEventQueueMessage(env, msg.body);
        msg.ack();
      } catch (err) {
        console.error("Event queue error (will retry):", err);
        msg.retry();
      }
    }
  },
};

export { CompanyBilling, GenerateSalesReportWorkflow };
