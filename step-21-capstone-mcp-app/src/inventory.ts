import postgres from "postgres";
import type { Env } from "./env";
import type { TenantContext } from "./tenant";

export type TxSql = postgres.TransactionSql;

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

export async function ensureInventorySeeded(
  tx: TxSql,
  orgId: string,
  userId = "system",
): Promise<void> {
  const existing = await tx`
    SELECT 1 AS ok FROM suppliers WHERE org_id = ${orgId} LIMIT 1
  `;
  if (existing.length > 0) return;

  await tx`
    INSERT INTO company_settings (org_id, currency, low_stock_alert_enabled)
    VALUES (${orgId}, 'USD', true)
    ON CONFLICT (org_id) DO NOTHING
  `;

  const suppliers = [
    ["SUP-01", "Indus Valley Grains", "orders@indusgrains.example", 5, "Net 15"],
    ["SUP-02", "Lahore Edible Oils", "supply@lahoreoils.example", 3, "Net 30"],
    ["SUP-03", "Karachi Beverage & Roast", "trade@karachiroast.example", 7, "COD"],
  ] as const;

  for (const [id, name, email, lead, terms] of suppliers) {
    await tx`
      INSERT INTO suppliers (org_id, supplier_id, name, email, lead_time_days, payment_terms)
      VALUES (${orgId}, ${id}, ${name}, ${email}, ${lead}, ${terms})
      ON CONFLICT (org_id, supplier_id) DO NOTHING
    `;
  }

  const products = [
    ["SKU-101", "Basmati Rice 25kg", "Grains", "SUP-01", 42.0, 8, 15, "Long-grain aged basmati rice in 25kg wholesale sacks."],
    ["SKU-102", "Cooking Oil 5L", "Oils", "SUP-02", 12.5, 24, 20, "Refined vegetable cooking oil in 5L commercial jerrycans."],
    ["SKU-103", "Green Tea Box 100s", "Beverages", "SUP-03", 9.5, 5, 12, "Premium loose-leaf green tea 100-bag boxes for cafes."],
    ["SKU-104", "Red Lentils 10kg", "Grains", "SUP-01", 15.0, 30, 15, "Split masoor lentils in 10kg pantry bags."],
    ["SKU-105", "Whole Wheat Flour 20kg", "Grains", "SUP-01", 18.0, 4, 10, "Stone-ground whole wheat flour for bakeries."],
    ["SKU-106", "Arabica Coffee 1kg", "Beverages", "SUP-03", 21.0, 18, 10, "Single-origin roasted arabica coffee beans."],
  ] as const;

  for (const [sku, name, cat, sup, cost, onHand, reorder, desc] of products) {
    await tx`
      INSERT INTO inventory_products (org_id, sku, name, category, supplier_id, unit_cost, on_hand, reorder_point, description)
      VALUES (${orgId}, ${sku}, ${name}, ${cat}, ${sup}, ${cost}, ${onHand}, ${reorder}, ${desc})
      ON CONFLICT (org_id, sku) DO NOTHING
    `;
  }

  await tx`
    INSERT INTO purchase_orders (org_id, po_id, supplier_id, status, notes, created_by_user_id)
    VALUES
      (${orgId}, 'PO-2026-001', 'SUP-01', 'received', 'Initial Q4 grain restock.', ${userId}),
      (${orgId}, 'PO-2026-002', 'SUP-03', 'submitted', 'Urgent green tea replenishment.', ${userId})
    ON CONFLICT (org_id, po_id) DO NOTHING
  `;

  await tx`
    INSERT INTO po_items (org_id, po_id, line_number, sku, quantity, unit_cost)
    VALUES
      (${orgId}, 'PO-2026-001', 1, 'SKU-101', 20, 42.00),
      (${orgId}, 'PO-2026-002', 1, 'SKU-103', 15, 9.50)
    ON CONFLICT (org_id, po_id, line_number) DO NOTHING
  `;
}

export async function forTenant<T>(
  env: Env,
  ctx: Pick<TenantContext, "orgId" | "tier"> & { userId?: string },
  fn: (tx: TxSql) => Promise<T>,
  options: { seedIfEmpty?: boolean } = {},
): Promise<T> {
  const dbInfo = resolveTenantDatabase(env, ctx);
  const sql = postgres(dbInfo.connectionString, { max: 1, prepare: false });
  const shouldSeed = options.seedIfEmpty ?? true;

  try {
    return (await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${ctx.orgId}, true)`;
      if (shouldSeed) {
        await ensureInventorySeeded(tx, ctx.orgId, ctx.userId ?? "system");
      }
      return await fn(tx);
    })) as T;
  } finally {
    await sql.end();
  }
}

export async function listInventory(
  tx: TxSql,
  orgId: string,
  filters: { lowStockOnly?: boolean; category?: string; search?: string; limit?: number } = {},
) {
  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 50);
  const searchPattern = filters.search ? `%${filters.search.trim()}%` : null;

  const rows = await tx`
    SELECT
      p.sku,
      p.name,
      p.category,
      p.supplier_id,
      s.name AS supplier_name,
      s.lead_time_days,
      p.unit_cost::float8 AS unit_cost,
      p.on_hand,
      p.reorder_point,
      (p.on_hand <= p.reorder_point) AS needs_reorder
    FROM inventory_products p
    JOIN suppliers s ON s.org_id = p.org_id AND s.supplier_id = p.supplier_id
    WHERE p.org_id = ${orgId}
      ${filters.lowStockOnly ? tx`AND p.on_hand <= p.reorder_point` : tx``}
      ${filters.category ? tx`AND lower(p.category) = ${filters.category.trim().toLowerCase()}` : tx``}
      ${searchPattern ? tx`AND (p.name ILIKE ${searchPattern} OR p.sku ILIKE ${searchPattern})` : tx``}
    ORDER BY (p.on_hand <= p.reorder_point) DESC, p.sku ASC
    LIMIT ${limit}
  `;

  return rows;
}

export async function getInventoryKpis(tx: TxSql, orgId: string) {
  const [agg] = await tx<
    Array<{
      sku_count: number;
      total_units: number;
      total_value: number;
      low_stock_count: number;
    }>
  >`
    SELECT
      COUNT(*)::int AS sku_count,
      COALESCE(SUM(on_hand), 0)::int AS total_units,
      COALESCE(SUM(on_hand * unit_cost), 0)::float8 AS total_value,
      COUNT(*) FILTER (WHERE on_hand <= reorder_point)::int AS low_stock_count
    FROM inventory_products
    WHERE org_id = ${orgId}
  `;

  const [poAgg] = await tx<
    Array<{ open_po_count: number; open_po_value: number }>
  >`
    SELECT
      COUNT(DISTINCT po.po_id)::int AS open_po_count,
      COALESCE(SUM(pi.quantity * pi.unit_cost), 0)::float8 AS open_po_value
    FROM purchase_orders po
    LEFT JOIN po_items pi ON pi.org_id = po.org_id AND pi.po_id = po.po_id
    WHERE po.org_id = ${orgId} AND po.status IN ('draft', 'submitted', 'approved')
  `;

  const lowStockItems = await tx`
    SELECT sku, name, on_hand, reorder_point, supplier_id
    FROM inventory_products
    WHERE org_id = ${orgId} AND on_hand <= reorder_point
    ORDER BY (reorder_point - on_hand) DESC, sku ASC
    LIMIT 5
  `;

  return {
    skuCount: Number(agg?.sku_count ?? 0),
    totalUnits: Number(agg?.total_units ?? 0),
    totalStockValue: Math.round(Number(agg?.total_value ?? 0) * 100) / 100,
    lowStockCount: Number(agg?.low_stock_count ?? 0),
    openPoCount: Number(poAgg?.open_po_count ?? 0),
    openPoValue: Math.round(Number(poAgg?.open_po_value ?? 0) * 100) / 100,
    lowStockItems,
  };
}

export async function recordStockMovement(
  tx: TxSql,
  orgId: string,
  userId: string,
  input: { sku: string; deltaQty: number; reason: "sale" | "restock" | "adjustment"; note?: string },
) {
  const [prod] = await tx<Array<{ sku: string; name: string; on_hand: number }>>`
    SELECT sku, name, on_hand
    FROM inventory_products
    WHERE org_id = ${orgId} AND sku = ${input.sku}
    LIMIT 1
  `;
  if (!prod) {
    throw new Error(`SKU "${input.sku}" not found for your company.`);
  }
  const nextQty = prod.on_hand + input.deltaQty;
  if (nextQty < 0) {
    throw new Error(
      `Insufficient stock for "${input.sku}": ${prod.on_hand} on hand, cannot apply delta ${input.deltaQty}.`,
    );
  }

  await tx`
    UPDATE inventory_products
    SET on_hand = ${nextQty}
    WHERE org_id = ${orgId} AND sku = ${input.sku}
  `;

  const movementId = `MOV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await tx`
    INSERT INTO stock_movements (org_id, movement_id, sku, delta_qty, reason, note, created_by_user_id)
    VALUES (${orgId}, ${movementId}, ${input.sku}, ${input.deltaQty}, ${input.reason}, ${input.note ?? ""}, ${userId})
  `;

  return {
    movementId,
    sku: prod.sku,
    name: prod.name,
    previousOnHand: prod.on_hand,
    deltaQty: input.deltaQty,
    newOnHand: nextQty,
    reason: input.reason,
  };
}

export async function createPurchaseOrder(
  tx: TxSql,
  orgId: string,
  userId: string,
  input: { supplierId: string; notes?: string; items: Array<{ sku: string; quantity: number }> },
) {
  const [sup] = await tx<
    Array<{ supplier_id: string; name: string; lead_time_days: number; payment_terms: string }>
  >`
    SELECT supplier_id, name, lead_time_days, payment_terms
    FROM suppliers
    WHERE org_id = ${orgId} AND supplier_id = ${input.supplierId}
    LIMIT 1
  `;
  if (!sup) {
    throw new Error(`Supplier "${input.supplierId}" not found for your company.`);
  }

  const poId = `PO-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  await tx`
    INSERT INTO purchase_orders (org_id, po_id, supplier_id, status, notes, created_by_user_id)
    VALUES (${orgId}, ${poId}, ${sup.supplier_id}, 'submitted', ${input.notes ?? ""}, ${userId})
  `;

  let totalCost = 0;
  const lineItems: Array<{ sku: string; name: string; quantity: number; unitCost: number }> = [];

  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i]!;
    const [prod] = await tx<Array<{ sku: string; name: string; unit_cost: number }>>`
      SELECT sku, name, unit_cost::float8 AS unit_cost
      FROM inventory_products
      WHERE org_id = ${orgId} AND sku = ${item.sku}
      LIMIT 1
    `;
    if (!prod) {
      throw new Error(`SKU "${item.sku}" not found for your company.`);
    }
    await tx`
      INSERT INTO po_items (org_id, po_id, line_number, sku, quantity, unit_cost)
      VALUES (${org_idFallback(orgId)}, ${poId}, ${i + 1}, ${prod.sku}, ${item.quantity}, ${prod.unit_cost})
    `;
    totalCost += prod.unit_cost * item.quantity;
    lineItems.push({
      sku: prod.sku,
      name: prod.name,
      quantity: item.quantity,
      unitCost: prod.unit_cost,
    });
  }

  return {
    poId,
    status: "submitted" as const,
    supplier: sup,
    notes: input.notes ?? "",
    totalCost: Math.round(totalCost * 100) / 100,
    items: lineItems,
  };
}

function org_idFallback(orgId: string) {
  return orgId;
}

export async function getPurchaseOrder(tx: TxSql, orgId: string, poId: string) {
  const [po] = await tx<
    Array<{
      po_id: string;
      supplier_id: string;
      supplier_name: string;
      lead_time_days: number;
      payment_terms: string;
      status: string;
      notes: string;
      created_at: string;
    }>
  >`
    SELECT
      po.po_id, po.supplier_id, s.name AS supplier_name,
      s.lead_time_days, s.payment_terms, po.status, po.notes,
      po.created_at::text AS created_at
    FROM purchase_orders po
    JOIN suppliers s ON s.org_id = po.org_id AND s.supplier_id = po.supplier_id
    WHERE po.org_id = ${orgId} AND po.po_id = ${poId}
    LIMIT 1
  `;
  if (!po) {
    throw new Error(`Purchase order "${poId}" not found for your company.`);
  }

  const items = await tx<
    Array<{ line_number: number; sku: string; name: string; quantity: number; unit_cost: number }>
  >`
    SELECT pi.line_number, pi.sku, p.name, pi.quantity, pi.unit_cost::float8 AS unit_cost
    FROM po_items pi
    JOIN inventory_products p ON p.org_id = pi.org_id AND p.sku = pi.sku
    WHERE pi.org_id = ${orgId} AND pi.po_id = ${poId}
    ORDER BY pi.line_number ASC
  `;

  const totalCost = items.reduce((acc, r) => acc + Number(r.unit_cost) * Number(r.quantity), 0);

  return {
    poId: po.po_id,
    status: po.status,
    supplier: {
      supplierId: po.supplier_id,
      name: po.supplier_name,
      leadTimeDays: po.lead_time_days,
      paymentTerms: po.payment_terms,
    },
    notes: po.notes,
    createdAt: po.created_at,
    totalCost: Math.round(totalCost * 100) / 100,
    items,
  };
}

export async function receivePurchaseOrder(
  tx: TxSql,
  orgId: string,
  userId: string,
  poId: string,
) {
  const po = await getPurchaseOrder(tx, orgId, poId);
  if (po.status === "received") {
    return { ...po, alreadyReceived: true };
  }
  if (po.status === "cancelled") {
    throw new Error(`Purchase order "${poId}" is cancelled and cannot be received.`);
  }

  for (const item of po.items) {
    await recordStockMovement(tx, orgId, userId, {
      sku: item.sku,
      deltaQty: item.quantity,
      reason: "restock",
      note: `Received via ${poId}`,
    });
  }

  await tx`
    UPDATE purchase_orders
    SET status = 'received'
    WHERE org_id = ${orgId} AND po_id = ${poId}
  `;

  return { ...(await getPurchaseOrder(tx, orgId, poId)), alreadyReceived: false };
}

