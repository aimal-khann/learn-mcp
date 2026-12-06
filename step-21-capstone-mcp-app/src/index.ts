import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { createAuth } from "./auth";
import {
  createCheckoutSession,
  enforcePlanAndUsage,
  getMyPlan,
  processStripeWebhook,
  signStripeWebhookPayload,
} from "./billing";
import { CompanyBilling } from "./company-billing";
import type { Env } from "./env";
import {
  INVENTORY_KPI_HTML,
  PLAN_STATUS_HTML,
  PO_CARD_HTML,
  REORDER_FORM_HTML,
  STOCK_TABLE_HTML,
} from "./generated-widgets";
import {
  createPurchaseOrder,
  forTenant,
  getInventoryKpis,
  getPurchaseOrder,
  listInventory,
  receivePurchaseOrder,
  recordStockMovement,
  resolveTenantDatabase,
} from "./inventory";
import { logToolCall } from "./observability";
import { renderConsentPage, renderLoginPage } from "./pages";
import { findInventoryByMeaning, searchSupplierTerms } from "./retrieval";
import {
  checkToolAuthorization,
  recordAuditLog,
  requireDestructiveConfirmation,
  sanitizeErrorForClient,
  wrapUntrustedData,
} from "./security";
import { authenticateMcpRequest, type TenantContext } from "./tenant";
import { getUserStateName, getUserStateStub, UserState } from "./user-state";

export { CompanyBilling, UserState };

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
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

const STOCK_TABLE_URI = "ui://stockroom/stock-table.html";
const REORDER_FORM_URI = "ui://stockroom/reorder-form.html";
const PO_CARD_URI = "ui://stockroom/po-card.html";
const INVENTORY_KPI_URI = "ui://stockroom/inventory-kpi.html";
const PLAN_STATUS_URI = "ui://stockroom/plan-status.html";

function createServer(
  env: Env,
  tenant: TenantContext,
  baseUrl: string,
): McpServer {
  const server = new McpServer({
    name: "stockroom-inventory-mcp",
    version: "1.0.0",
  });

  // Security & billing wrapper: enforce plan quota, per-tool scopes, audit log calls, and sanitize errors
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
        logToolCall(
          tenant,
          name,
          performance.now() - startMs,
          "denied",
          "QuotaExceeded",
        );
        await recordAuditLog(env, tenant, name, "denied", {
          reason: "QuotaExceeded",
        });
        return quota.response;
      }
      const authz = checkToolAuthorization(tenant, name);
      if (!authz.ok) {
        logToolCall(
          tenant,
          name,
          performance.now() - startMs,
          "denied",
          "ForbiddenError",
        );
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
    "stock_table_ui",
    STOCK_TABLE_URI,
    {
      title: "Stockroom Inventory Table",
      description:
        "Interactive stock levels table with low-stock filter and quick restock actions.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: STOCK_TABLE_URI,
          mimeType: "text/html;profile=mcp-app",
          text: STOCK_TABLE_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "reorder_form_ui",
    REORDER_FORM_URI,
    {
      title: "Purchase Order Reorder Form",
      description:
        "Interactive supplier and SKU reorder form for creating purchase orders.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: REORDER_FORM_URI,
          mimeType: "text/html;profile=mcp-app",
          text: REORDER_FORM_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "po_card_ui",
    PO_CARD_URI,
    {
      title: "Purchase Order Detail Card",
      description:
        "Purchase order summary card with line items, supplier lead time, and one-click receiving.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: PO_CARD_URI,
          mimeType: "text/html;profile=mcp-app",
          text: PO_CARD_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "inventory_kpi_ui",
    INVENTORY_KPI_URI,
    {
      title: "Inventory KPI Dashboard",
      description:
        "Executive stockroom KPIs: total stock value, low-stock SKUs, and open purchase orders.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: INVENTORY_KPI_URI,
          mimeType: "text/html;profile=mcp-app",
          text: INVENTORY_KPI_HTML,
        },
      ],
    }),
  );

  server.registerResource(
    "plan_status_ui",
    PLAN_STATUS_URI,
    {
      title: "Plan Status & Billing",
      description:
        "Current company subscription tier, monthly tool usage, and self-serve upgrade options.",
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

  // 1. list_inventory
  server.registerTool(
    "list_inventory",
    {
      title: "List Stockroom Inventory",
      description:
        "List inventory products, stock on hand, reorder points, and low-stock flags for the active company. Opens the interactive Stock Table widget.",
      inputSchema: {
        lowStockOnly: z
          .boolean()
          .optional()
          .describe("When true, only return SKUs at or below their reorder point."),
        category: z.string().optional().describe("Optional category filter."),
        search: z.string().optional().describe("Optional SKU or product name filter."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      _meta: { ui: { resourceUri: STOCK_TABLE_URI } },
    },
    async ({ lowStockOnly, category, search, limit }) => {
      const items = await forTenant(env, tenant, (tx) =>
        listInventory(tx, tenant.orgId, {
          lowStockOnly,
          category,
          search,
          limit,
        }),
      );
      return {
        structuredContent: {
          company: tenant.orgName,
          orgId: tenant.orgId,
          route: routeInfo.dbBinding,
          items,
        },
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              { company: tenant.orgName, count: items.length, items },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 2. get_inventory_kpis
  server.registerTool(
    "get_inventory_kpis",
    {
      title: "Get Inventory KPIs",
      description:
        "Summarize total stock valuation, SKU count, low-stock count, and open purchase order exposure. Opens the Inventory KPI Dashboard widget.",
      inputSchema: {},
      _meta: { ui: { resourceUri: INVENTORY_KPI_URI } },
    },
    async () => {
      const kpis = await forTenant(env, tenant, (tx) =>
        getInventoryKpis(tx, tenant.orgId),
      );
      return {
        structuredContent: {
          company: tenant.orgName,
          ...kpis,
        },
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ company: tenant.orgName, ...kpis }, null, 2),
          },
        ],
      };
    },
  );

  // 3. open_reorder_form
  server.registerTool(
    "open_reorder_form",
    {
      title: "Open Reorder Form",
      description:
        "Open the interactive Purchase Order Reorder Form pre-populated with the company's suppliers and SKUs.",
      inputSchema: {},
      _meta: { ui: { resourceUri: REORDER_FORM_URI } },
    },
    async () => {
      const data = await forTenant(env, tenant, async (tx) => {
        const suppliers = await tx`
          SELECT supplier_id, name, payment_terms
          FROM suppliers
          WHERE org_id = ${tenant.orgId}
          ORDER BY supplier_id ASC
        `;
        const products = await listInventory(tx, tenant.orgId, { limit: 100 });
        return { suppliers, products };
      });
      return {
        structuredContent: {
          company: tenant.orgName,
          suppliers: data.suppliers,
          products: data.products,
        },
        content: [
          {
            type: "text" as const,
            text: `Opened reorder form for ${tenant.orgName} with ${data.suppliers.length} suppliers and ${data.products.length} SKUs.`,
          },
        ],
      };
    },
  );

  // 4. create_purchase_order
  server.registerTool(
    "create_purchase_order",
    {
      title: "Create Purchase Order",
      description:
        "Create a new purchase order for a supplier with one or more SKU line items. Opens the Purchase Order Card widget.",
      inputSchema: {
        supplierId: z.string().min(1).describe("Supplier ID, e.g. SUP-01."),
        notes: z.string().optional().describe("Optional PO notes."),
        items: z
          .array(
            z.object({
              sku: z.string().min(1),
              quantity: z.number().int().positive(),
            }),
          )
          .min(1),
      },
      _meta: { ui: { resourceUri: PO_CARD_URI } },
    },
    async ({ supplierId, notes, items }) => {
      const rateLimitErr = await checkWriteLimit(env, tenant);
      if (rateLimitErr) return rateLimitErr;

      const created = await forTenant(env, tenant, async (tx) => {
        const po = await createPurchaseOrder(tx, tenant.orgId, tenant.userId, {
          supplierId,
          notes,
          items,
        });
        return getPurchaseOrder(tx, tenant.orgId, po.poId);
      });
      return {
        structuredContent: created,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(created, null, 2),
          },
        ],
      };
    },
  );

  // 5. get_purchase_order
  server.registerTool(
    "get_purchase_order",
    {
      title: "Get Purchase Order",
      description:
        "Fetch full details, supplier info, and line items for a purchase order. Opens the Purchase Order Card widget.",
      inputSchema: {
        poId: z.string().min(1).describe("Purchase order ID, e.g. PO-1001."),
      },
      _meta: { ui: { resourceUri: PO_CARD_URI } },
    },
    async ({ poId }) => {
      const po = await forTenant(env, tenant, (tx) =>
        getPurchaseOrder(tx, tenant.orgId, poId),
      );
      return {
        structuredContent: po,
        content: [{ type: "text" as const, text: JSON.stringify(po, null, 2) }],
      };
    },
  );

  // 6. receive_purchase_order
  server.registerTool(
    "receive_purchase_order",
    {
      title: "Receive Purchase Order",
      description:
        "Admin-only: mark a purchase order as received and automatically increment on-hand stock for all line items.",
      inputSchema: {
        poId: z.string().min(1).describe("Purchase order ID to receive."),
      },
      _meta: { ui: { resourceUri: PO_CARD_URI } },
    },
    async ({ poId }) => {
      const rateLimitErr = await checkWriteLimit(env, tenant);
      if (rateLimitErr) return rateLimitErr;

      const received = await forTenant(env, tenant, async (tx) => {
        await receivePurchaseOrder(tx, tenant.orgId, tenant.userId, poId);
        return getPurchaseOrder(tx, tenant.orgId, poId);
      });
      return {
        structuredContent: received,
        content: [{ type: "text" as const, text: JSON.stringify(received, null, 2) }],
      };
    },
  );

  // 7. record_stock_movement
  server.registerTool(
    "record_stock_movement",
    {
      title: "Record Stock Movement",
      description:
        "Adjust stock on hand for a SKU (sale, restock, or inventory adjustment). Rejects changes that would drop stock below zero.",
      inputSchema: {
        sku: z.string().min(1).describe("Product SKU, e.g. SKU-101."),
        deltaQty: z
          .number()
          .int()
          .refine((n) => n !== 0, "deltaQty must be non-zero")
          .describe("Positive to add stock, negative to deduct stock."),
        reason: z.enum(["sale", "restock", "adjustment"]),
        note: z.string().optional(),
      },
      _meta: { ui: { resourceUri: STOCK_TABLE_URI } },
    },
    async ({ sku, deltaQty, reason, note }) => {
      const rateLimitErr = await checkWriteLimit(env, tenant);
      if (rateLimitErr) return rateLimitErr;

      const result = await forTenant(env, tenant, async (tx) => {
        const movement = await recordStockMovement(
          tx,
          tenant.orgId,
          tenant.userId,
          { sku, deltaQty, reason, note },
        );
        const items = await listInventory(tx, tenant.orgId, { limit: 100 });
        return { movement, items };
      });

      return {
        structuredContent: {
          company: tenant.orgName,
          movement: result.movement,
          items: result.items,
        },
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(result.movement, null, 2),
          },
        ],
      };
    },
  );

  // 8. add_to_po_draft (UserState DO)
  server.registerTool(
    "add_to_po_draft",
    {
      title: "Add Item to PO Draft",
      description:
        "Add or update a SKU line item in your persistent multi-turn purchase order draft (stored in UserState Durable Object).",
      inputSchema: {
        supplierId: z.string().min(1),
        sku: z.string().min(1),
        quantity: z.number().int().positive(),
        notes: z.string().optional(),
      },
      _meta: { ui: { resourceUri: REORDER_FORM_URI } },
    },
    async ({ supplierId, sku, quantity, notes }) => {
      const rateLimitErr = await checkWriteLimit(env, tenant);
      if (rateLimitErr) return rateLimitErr;

      const stub = getUserStateStub(env, tenant);
      const draft = await stub.addToDraft({
        supplierId,
        notes,
        items: [{ sku, quantity }],
      });
      return {
        structuredContent: {
          company: tenant.orgName,
          draft,
          userStateKey: getUserStateName(tenant),
        },
        content: [{ type: "text" as const, text: JSON.stringify(draft, null, 2) }],
      };
    },
  );

  // 9. view_po_draft (UserState DO)
  server.registerTool(
    "view_po_draft",
    {
      title: "View PO Draft",
      description:
        "View your current multi-turn purchase order draft stored in UserState Durable Object.",
      inputSchema: {},
      _meta: { ui: { resourceUri: REORDER_FORM_URI } },
    },
    async () => {
      const stub = getUserStateStub(env, tenant);
      const draft = await stub.getDraft();
      return {
        structuredContent: {
          company: tenant.orgName,
          draft,
          userStateKey: getUserStateName(tenant),
        },
        content: [
          {
            type: "text" as const,
            text: draft
              ? JSON.stringify(draft, null, 2)
              : "No active PO draft. Use add_to_po_draft to start one.",
          },
        ],
      };
    },
  );

  // 10. clear_po_draft (UserState DO + Sealed Confirmation)
  server.registerTool(
    "clear_po_draft",
    {
      title: "Clear PO Draft",
      description:
        "Discard your active purchase order draft. Requires explicit sealed confirmation before clearing.",
      inputSchema: {
        confirmationToken: z
          .string()
          .optional()
          .describe("Signed requestState token returned on the first call."),
        confirmationText: z
          .string()
          .optional()
          .describe('Type "CLEAR DRAFT" to confirm discarding the draft.'),
      },
    },
    async ({ confirmationToken, confirmationText }) => {
      const rateLimitErr = await checkWriteLimit(env, tenant);
      if (rateLimitErr) return rateLimitErr;

      const gate = await requireDestructiveConfirmation(env, tenant, {
        toolName: "clear_po_draft",
        args: { action: "clear_po_draft" },
        requiredPhrase: "CLEAR DRAFT",
        summary: "Discard your active purchase order draft.",
        confirmationToken,
        confirmationText,
      });
      if (!gate.confirmed) {
        return gate.response;
      }

      const stub = getUserStateStub(env, tenant);
      await stub.clearDraft();
      return {
        structuredContent: { cleared: true, company: tenant.orgName },
        content: [{ type: "text" as const, text: "Active PO draft cleared." }],
      };
    },
  );

  // 11. submit_po_draft (UserState DO -> Postgres PO)
  server.registerTool(
    "submit_po_draft",
    {
      title: "Submit PO Draft",
      description:
        "Convert your saved multi-turn PO draft into a live Purchase Order in PostgreSQL and clear the draft.",
      inputSchema: {},
      _meta: { ui: { resourceUri: PO_CARD_URI } },
    },
    async () => {
      const rateLimitErr = await checkWriteLimit(env, tenant);
      if (rateLimitErr) return rateLimitErr;

      const stub = getUserStateStub(env, tenant);
      const draft = await stub.getDraft();
      if (!draft || draft.items.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "No active PO draft to submit. Use add_to_po_draft first.",
            },
          ],
        };
      }

      const created = await forTenant(env, tenant, async (tx) => {
        const po = await createPurchaseOrder(tx, tenant.orgId, tenant.userId, {
          supplierId: draft.supplierId,
          notes: draft.notes,
          items: draft.items,
        });
        return getPurchaseOrder(tx, tenant.orgId, po.poId);
      });
      await stub.clearDraft();

      return {
        structuredContent: created,
        content: [{ type: "text" as const, text: JSON.stringify(created, null, 2) }],
      };
    },
  );

  // 12. search_supplier_terms (pgvector + Workers AI + Untrusted Data wrapper)
  server.registerTool(
    "search_supplier_terms",
    {
      title: "Search Supplier Terms",
      description:
        "Semantic pgvector search over supplier lead times, MOQs, damage claim rules, and payment terms. Abstains if no passage meets the similarity threshold.",
      inputSchema: {
        query: z.string().min(2),
        threshold: z.number().min(0).max(1).optional(),
      },
    },
    async ({ query, threshold }) => {
      const result = await forTenant(env, tenant, (tx) =>
        searchSupplierTerms(tx, env, tenant.orgId, query, threshold),
      );
      const safeWrapped = wrapUntrustedData(
        "supplier_terms",
        JSON.stringify(result, null, 2),
      );
      return {
        structuredContent: result,
        content: [{ type: "text" as const, text: safeWrapped }],
      };
    },
  );

  // 13. find_inventory_by_meaning (pgvector + Workers AI)
  server.registerTool(
    "find_inventory_by_meaning",
    {
      title: "Find Inventory by Meaning",
      description:
        "Semantic search across inventory SKUs using natural language descriptions (e.g. 'ergonomic desk lighting' or 'packaging tape').",
      inputSchema: {
        query: z.string().min(2),
      },
      _meta: { ui: { resourceUri: STOCK_TABLE_URI } },
    },
    async ({ query }) => {
      const result = await forTenant(env, tenant, (tx) =>
        findInventoryByMeaning(tx, env, tenant.orgId, query),
      );
      return {
        structuredContent: {
          company: tenant.orgName,
          query,
          items: result.map((m) => ({
            ...m,
            supplier_name: m.category,
            needs_reorder: Number(m.on_hand) <= Number(m.reorder_point),
          })),
        },
        content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  // 14. list_my_companies
  server.registerTool(
    "list_my_companies",
    {
      title: "List My Companies",
      description:
        "List all companies/organizations the authenticated user belongs to and show the currently active company.",
      inputSchema: {},
    },
    async () => {
      const auth = createAuth(env, baseUrl);
      const rows = await env.AUTH_DB.prepare(
        `SELECT o.id, o.name, o.slug, m.role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ?
         ORDER BY o.name ASC`,
      )
        .bind(tenant.userId)
        .all<{ id: string; name: string; slug: string; role: string }>();

      const companies = rows.results ?? [];
      void auth;
      return {
        structuredContent: {
          activeOrgId: tenant.orgId,
          activeOrgName: tenant.orgName,
          role: tenant.role,
          companies,
        },
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                activeOrgId: tenant.orgId,
                activeOrgName: tenant.orgName,
                companies,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 15. get_my_plan
  server.registerTool(
    "get_my_plan",
    {
      title: "Get My Plan & Usage",
      description:
        "View your company's current subscription tier (Free, Pro, Ultra), monthly tool call quota, and upgrade options. Opens the Plan Status widget.",
      inputSchema: {},
      _meta: { ui: { resourceUri: PLAN_STATUS_URI } },
    },
    async () => {
      const status = await getMyPlan(env, tenant, baseUrl);
      return {
        structuredContent: status,
        content: [{ type: "text" as const, text: JSON.stringify(status, null, 2) }],
      };
    },
  );

  // 16. upgrade_plan
  server.registerTool(
    "upgrade_plan",
    {
      title: "Upgrade Company Plan",
      description:
        "Admin-only: generate a Stripe Test-Mode Checkout URL to upgrade the active company to Pro ($29/mo, 1,000 calls) or Ultra ($99/mo, 5,000 calls).",
      inputSchema: {
        planId: z.enum(["pro", "ultra"]).default("pro"),
      },
    },
    async ({ planId }) => {
      const session = await createCheckoutSession(
        env,
        tenant,
        planId,
        baseUrl,
      );
      if (!session.ok) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: session.error }],
        };
      }
      return {
        content: [
          {
            type: "text" as const,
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
          step: "21-capstone-mcp-app",
          app: "stockroom-inventory-mcp",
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

      const mcpHandler = createMcpHandler(
        () => createServer(env, authResult.tenant, baseUrl),
        { route: "/mcp" },
      );

      const res = await mcpHandler(request, env, ctx);
      return withCors(res);
    }

    return withCors(Response.json({ error: "Not found" }, { status: 404 }));
  },
};
