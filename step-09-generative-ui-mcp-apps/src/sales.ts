import postgres from "postgres";
import type { Env } from "./env";
import {
  SAMPLE_CATEGORIES,
  SAMPLE_CUSTOMERS,
  SAMPLE_ORDER_ITEMS,
  SAMPLE_ORDERS,
  SAMPLE_PRODUCTS,
} from "./seed-data";
import { tenantKey, type TenantContext } from "./tenant";

export type TxSql = postgres.TransactionSql;

export interface OrderFilters {
  customerId?: string;
  productId?: string;
  status?: "paid" | "pending" | "refunded";
  startDate?: string;
  endDate?: string;
  cursor?: string;
  limit?: number;
}

export interface CreateOrderInput {
  customerId: string;
  orderDate?: string;
  status?: "paid" | "pending";
  items: Array<{ productId: string; quantity: number }>;
}

export interface CompanySettings {
  org_id: string;
  currency: string;
  fiscal_year_start_month: number;
  sales_threshold: number;
  source: "kv_cache" | "neon";
  tier: "shared" | "enterprise";
  dbBinding: "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE";
}

export function resolveTenantDatabase(
  env: Env,
  ctx: Pick<TenantContext, "tier">,
): {
  connectionString: string;
  dbBinding: "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE";
  viaHyperdrive: boolean;
} {
  if (ctx.tier === "enterprise") {
    const hdConn = env.HYPERDRIVE_ENTERPRISE?.connectionString;
    const isLocalProxy = hdConn ? /127\.0\.0\.1|localhost/.test(hdConn) : false;
    return {
      connectionString:
        !isLocalProxy && hdConn
          ? hdConn
          : env.ENTERPRISE_DATABASE_URL || env.DATABASE_URL,
      dbBinding: "HYPERDRIVE_ENTERPRISE",
      viaHyperdrive: Boolean(env.HYPERDRIVE_ENTERPRISE),
    };
  }

  const hdConn = env.HYPERDRIVE?.connectionString;
  const isLocalProxy = hdConn ? /127\.0\.0\.1|localhost/.test(hdConn) : false;
  return {
    connectionString: !isLocalProxy && hdConn ? hdConn : env.DATABASE_URL,
    dbBinding: "HYPERDRIVE",
    viaHyperdrive: Boolean(env.HYPERDRIVE),
  };
}

/**
 * Tenant router + transaction guard:
 * - Routes shared tier -> HYPERDRIVE, enterprise tier -> HYPERDRIVE_ENTERPRISE
 * - Sets app.tenant_id locally for the transaction and drops to stockroom_app
 * - Seeds sample 3NF data on first access for the org
 */
export async function forTenant<T>(
  env: Env,
  ctx: Pick<TenantContext, "orgId" | "tier">,
  fn: (tx: TxSql) => Promise<T>,
  options?: { seedIfEmpty?: boolean },
): Promise<T> {
  const { connectionString } = resolveTenantDatabase(env, ctx);
  const sql = postgres(connectionString, {
    max: 1,
    prepare: false,
    fetch_types: false,
  });

  try {
    return (await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${ctx.orgId}, true)`;
      await tx`SET LOCAL ROLE stockroom_app`;

      if (options?.seedIfEmpty !== false) {
        await ensureOrgSeeded(tx, ctx.orgId);
      }

      return await fn(tx);
    })) as T;
  } finally {
    await sql.end().catch(() => {});
  }
}

async function ensureOrgSeeded(tx: TxSql, orgId: string): Promise<void> {
  const existing = await tx`
    SELECT 1 AS ok FROM orders WHERE org_id = ${orgId} LIMIT 1
  `;
  if (existing.length > 0) return;

  const categories = SAMPLE_CATEGORIES.map((c) => ({ org_id: orgId, ...c }));
  const customers = SAMPLE_CUSTOMERS.map((c) => ({ org_id: orgId, ...c }));
  const products = SAMPLE_PRODUCTS.map((p) => ({ org_id: orgId, ...p }));
  const orders = SAMPLE_ORDERS.map((o) => ({ org_id: orgId, ...o }));
  const orderItems = SAMPLE_ORDER_ITEMS.map((oi) => ({ org_id: orgId, ...oi }));

  await tx`
    INSERT INTO categories ${tx(categories, "org_id", "category_id", "name")}
    ON CONFLICT (org_id, category_id) DO NOTHING
  `;
  await tx`
    INSERT INTO customers ${tx(customers, "org_id", "customer_id", "name", "email", "city")}
    ON CONFLICT (org_id, customer_id) DO NOTHING
  `;
  await tx`
    INSERT INTO products ${tx(products, "org_id", "product_id", "category_id", "name", "sku", "catalog_price")}
    ON CONFLICT (org_id, product_id) DO NOTHING
  `;
  await tx`
    INSERT INTO orders ${tx(orders, "org_id", "order_id", "customer_id", "order_date", "status")}
    ON CONFLICT (org_id, order_id) DO NOTHING
  `;
  await tx`
    INSERT INTO order_items ${tx(orderItems, "org_id", "order_id", "line_number", "product_id", "quantity", "unit_price")}
    ON CONFLICT (org_id, order_id, line_number) DO NOTHING
  `;
}

export async function listOrders(
  tx: TxSql,
  orgId: string,
  filters: OrderFilters,
) {
  const limit = Math.min(Math.max(filters.limit ?? 5, 1), 25);
  let cursorDate: string | null = null;
  let cursorOrderId: string | null = null;

  if (filters.cursor) {
    const parts = filters.cursor.split("|");
    if (parts.length === 2 && parts[0] && parts[1]) {
      cursorDate = parts[0];
      cursorOrderId = parts[1];
    }
  }

  const rows = await tx`
    SELECT
      o.order_id,
      o.order_date::text AS order_date,
      o.status,
      cu.customer_id,
      cu.name AS customer_name,
      cu.city,
      COUNT(oi.line_number)::int AS item_count,
      ROUND(COALESCE(SUM(oi.quantity * oi.unit_price), 0), 2)::float AS total_amount
    FROM orders o
    JOIN customers cu
      ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
    LEFT JOIN order_items oi
      ON oi.org_id = o.org_id AND oi.order_id = o.order_id
    WHERE o.org_id = ${orgId}
      AND (${filters.customerId ?? null}::text IS NULL OR o.customer_id = ${filters.customerId ?? null})
      AND (${filters.status ?? null}::text IS NULL OR o.status = ${filters.status ?? null})
      AND (${filters.startDate ?? null}::date IS NULL OR o.order_date >= ${filters.startDate ?? null}::date)
      AND (${filters.endDate ?? null}::date IS NULL OR o.order_date <= ${filters.endDate ?? null}::date)
      AND (${filters.productId ?? null}::text IS NULL OR EXISTS (
        SELECT 1 FROM order_items p_oi
        WHERE p_oi.org_id = o.org_id
          AND p_oi.order_id = o.order_id
          AND p_oi.product_id = ${filters.productId ?? null}
      ))
      AND (${cursorDate}::date IS NULL OR (o.order_date, o.order_id) < (${cursorDate}::date, ${cursorOrderId}::text))
    GROUP BY o.order_id, o.order_date, o.status, cu.customer_id, cu.name, cu.city
    ORDER BY o.order_date DESC, o.order_id DESC
    LIMIT ${limit + 1}
  `;

  const hasMore = rows.length > limit;
  const orders = hasMore ? rows.slice(0, limit) : rows;
  const last = orders[orders.length - 1] as
    | { order_date: string; order_id: string }
    | undefined;
  const nextCursor =
    hasMore && last ? `${last.order_date}|${last.order_id}` : null;

  return { orders, hasMore, nextCursor };
}

export async function getSalesSummary(
  tx: TxSql,
  orgId: string,
  groupBy: "month" | "product" | "customer",
) {
  if (groupBy === "month") {
    return tx`
      SELECT
        TO_CHAR(o.order_date, 'YYYY-MM') AS month,
        COUNT(DISTINCT o.order_id)::int AS order_count,
        ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS revenue
      FROM orders o
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = ${orgId} AND o.status = 'paid'
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 24
    `;
  }

  if (groupBy === "product") {
    return tx`
      SELECT
        p.product_id,
        p.name AS product_name,
        c.name AS category,
        p.catalog_price::float AS catalog_price,
        COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
        ROUND(COALESCE(SUM(oi.quantity * oi.unit_price), 0), 2)::float AS revenue
      FROM products p
      JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      LEFT JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
      LEFT JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id AND o.status = 'paid'
      WHERE p.org_id = ${orgId}
      GROUP BY p.product_id, p.name, c.name, p.catalog_price
      ORDER BY revenue DESC, p.product_id ASC
      LIMIT 25
    `;
  }

  return tx`
    SELECT
      cu.customer_id,
      cu.name AS customer_name,
      cu.city,
      COUNT(DISTINCT o.order_id)::int AS orders_placed,
      ROUND(COALESCE(SUM(oi.quantity * oi.unit_price), 0), 2)::float AS total_spend
    FROM customers cu
    LEFT JOIN orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id AND o.status = 'paid'
    LEFT JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
    WHERE cu.org_id = ${orgId}
    GROUP BY cu.customer_id, cu.name, cu.city
    ORDER BY total_spend DESC, cu.customer_id ASC
    LIMIT 25
  `;
}

export async function createOrder(
  tx: TxSql,
  orgId: string,
  input: CreateOrderInput,
) {
  if (!input.items || input.items.length === 0) {
    throw new Error("Order must include at least one item.");
  }

  const customerRows = await tx`
    SELECT customer_id, name, city
    FROM customers WHERE org_id = ${orgId} AND customer_id = ${input.customerId}
  `;
  if (customerRows.length === 0) {
    throw new Error("Customer not found.");
  }

  const resolvedItems: Array<{
    lineNumber: number;
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
  }> = [];

  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i]!;
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error(`Invalid quantity for product ${item.productId}.`);
    }
    const prodRows = await tx`
      SELECT product_id, name, catalog_price::float AS catalog_price
      FROM products
      WHERE org_id = ${orgId} AND product_id = ${item.productId} AND active = true
    `;
    if (prodRows.length === 0) {
      throw new Error("Product not found.");
    }
    const prod = prodRows[0] as {
      product_id: string;
      name: string;
      catalog_price: number;
    };
    resolvedItems.push({
      lineNumber: i + 1,
      productId: prod.product_id,
      productName: prod.name,
      quantity: item.quantity,
      unitPrice: prod.catalog_price,
    });
  }

  const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const orderDate = input.orderDate ?? new Date().toISOString().slice(0, 10);
  const status = input.status ?? "paid";

  await tx`
    INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
    VALUES (${orgId}, ${orderId}, ${input.customerId}, ${orderDate}::date, ${status})
  `;

  for (const line of resolvedItems) {
    await tx`
      INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
      VALUES (${orgId}, ${orderId}, ${line.lineNumber}, ${line.productId}, ${line.quantity}, ${line.unitPrice})
    `;
  }

  const totalAmount = Number(
    resolvedItems
      .reduce((acc, item) => acc + item.quantity * item.unitPrice, 0)
      .toFixed(2),
  );

  return {
    orderId,
    orderDate,
    status,
    customer: customerRows[0],
    items: resolvedItems,
    totalAmount,
  };
}

export async function getCompanySettings(
  env: Env,
  ctx: TenantContext,
): Promise<CompanySettings> {
  const key = tenantKey(ctx, "settings");
  const { dbBinding } = resolveTenantDatabase(env, ctx);
  const cached = await env.SETTINGS_KV.get(key, "json") as {
    currency: string;
    fiscal_year_start_month: number;
    sales_threshold: number;
  } | null;

  if (cached) {
    return {
      org_id: ctx.orgId,
      ...cached,
      source: "kv_cache",
      tier: ctx.tier,
      dbBinding,
    };
  }

  const row = await forTenant(
    env,
    ctx,
    async (tx) => {
      await tx`
        INSERT INTO company_settings (org_id)
        VALUES (${ctx.orgId})
        ON CONFLICT (org_id) DO NOTHING
      `;
      const rows = await tx`
        SELECT currency, fiscal_year_start_month::int AS fiscal_year_start_month, sales_threshold::float AS sales_threshold
        FROM company_settings
        WHERE org_id = ${ctx.orgId}
      `;
      return rows[0] as {
        currency: string;
        fiscal_year_start_month: number;
        sales_threshold: number;
      };
    },
    { seedIfEmpty: false },
  );

  await env.SETTINGS_KV.put(key, JSON.stringify(row), { expirationTtl: 300 });

  return {
    org_id: ctx.orgId,
    ...row,
    source: "neon",
    tier: ctx.tier,
    dbBinding,
  };
}

export async function updateCompanySettings(
  env: Env,
  ctx: TenantContext,
  input: {
    currency?: string;
    fiscalYearStartMonth?: number;
    salesThreshold?: number;
  },
): Promise<CompanySettings> {
  const key = tenantKey(ctx, "settings");
  const { dbBinding } = resolveTenantDatabase(env, ctx);

  const updated = await forTenant(
    env,
    ctx,
    async (tx) => {
      await tx`
        INSERT INTO company_settings (org_id)
        VALUES (${ctx.orgId})
        ON CONFLICT (org_id) DO NOTHING
      `;
      const rows = await tx`
        UPDATE company_settings
        SET
          currency = COALESCE(${input.currency?.toUpperCase() ?? null}, currency),
          fiscal_year_start_month = COALESCE(${input.fiscalYearStartMonth ?? null}, fiscal_year_start_month),
          sales_threshold = COALESCE(${input.salesThreshold ?? null}, sales_threshold),
          updated_at = NOW()
        WHERE org_id = ${ctx.orgId}
        RETURNING currency, fiscal_year_start_month::int AS fiscal_year_start_month, sales_threshold::float AS sales_threshold
      `;
      return rows[0] as {
        currency: string;
        fiscal_year_start_month: number;
        sales_threshold: number;
      };
    },
    { seedIfEmpty: false },
  );

  await env.SETTINGS_KV.delete(key);

  return {
    org_id: ctx.orgId,
    ...updated,
    source: "neon",
    tier: ctx.tier,
    dbBinding,
  };
}
