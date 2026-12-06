import type { Env } from "./env";
import { forTenant } from "./sales";
import {
  createTenantEnvelope,
  type IsolationTier,
  type TenantContext,
  type TenantEnvelope,
} from "./tenant";

export interface ImportQueueRow {
  rowNumber: number;
  raw: string;
}

export interface ImportQueueMessage {
  envelope: TenantEnvelope;
  tier: IsolationTier;
  importId: string;
  rows: ImportQueueRow[];
}

const EXPECTED_HEADER = "customer_id,order_date,status,product_id,quantity";
const MAX_CSV_BYTES = 50_000;
const MAX_CSV_ROWS = 200;
const BATCH_SIZE = 50;

export async function bulkImportOrders(
  env: Env,
  tenant: TenantContext,
  csvText: string,
) {
  if (csvText.length > MAX_CSV_BYTES) {
    throw new Error(`CSV exceeds maximum size of ${MAX_CSV_BYTES} bytes.`);
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least one data row.");
  }

  const header = lines[0]!.toLowerCase().replace(/\s+/g, "");
  if (header !== EXPECTED_HEADER) {
    throw new Error(`Invalid CSV header. Expected: ${EXPECTED_HEADER}`);
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    throw new Error(`CSV exceeds maximum of ${MAX_CSV_ROWS} data rows per import.`);
  }

  const importId = `IMP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  await forTenant(env, tenant, async (tx) => {
    await tx`
      INSERT INTO imports (org_id, import_id, created_by_user_id, status, total_rows)
      VALUES (${tenant.orgId}, ${importId}, ${tenant.userId}, 'queued', ${dataLines.length})
    `;
  });

  const envelope = createTenantEnvelope(tenant);
  let batchesQueued = 0;

  for (let i = 0; i < dataLines.length; i += BATCH_SIZE) {
    const slice = dataLines.slice(i, i + BATCH_SIZE).map((raw, idx) => ({
      rowNumber: i + idx + 1,
      raw,
    }));
    await env.IMPORTS_QUEUE.send({
      envelope,
      tier: tenant.tier,
      importId,
      rows: slice,
    });
    batchesQueued++;
  }

  return {
    importId,
    status: "queued",
    totalRows: dataLines.length,
    batchesQueued,
  };
}

export async function processImportMessage(
  env: Env,
  msgBody: ImportQueueMessage,
): Promise<{ status: "processed" | "refused"; done: number; failed: number }> {
  const { envelope, tier, importId, rows } = msgBody;

  // Re-check live D1 membership & role before writing any rows
  const membership = await env.AUTH_DB.prepare(
    `SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
  )
    .bind(envelope.orgId, envelope.userId)
    .first<{ role: string }>();

  const allowedRole =
    membership && (membership.role === "admin" || membership.role === "member");

  if (!allowedRole) {
    await forTenant(
      env,
      { orgId: envelope.orgId, tier },
      async (tx) => {
        await tx`
          UPDATE imports
          SET status = 'refused',
              refusal_reason = 'User membership or import permission was revoked mid-import.',
              updated_at = NOW()
          WHERE org_id = ${envelope.orgId} AND import_id = ${importId}
        `;
      },
      { seedIfEmpty: false },
    );
    return { status: "refused", done: 0, failed: 0 };
  }

  return forTenant(env, { orgId: envelope.orgId, tier }, async (tx) => {
    const impRows = await tx`
      SELECT status FROM imports
      WHERE org_id = ${envelope.orgId} AND import_id = ${importId}
      LIMIT 1
    `;
    if (impRows.length === 0 || impRows[0]?.status === "refused") {
      return { status: "refused", done: 0, failed: 0 };
    }

    const billRows = await tx<Array<{ status: string }>>`
      SELECT status FROM company_billing
      WHERE org_id = ${envelope.orgId}
      LIMIT 1
    `;
    if (billRows[0]?.status === "canceled") {
      await tx`
        UPDATE imports
        SET status = 'refused',
            refusal_reason = 'Subscription was canceled mid-import.',
            updated_at = NOW()
        WHERE org_id = ${envelope.orgId} AND import_id = ${importId}
      `;
      return { status: "refused", done: 0, failed: 0 };
    }

    let doneDelta = 0;
    let failedDelta = 0;

    for (const row of rows) {
      const cols = row.raw.split(",").map((c) => c.trim());
      if (cols.length !== 5) {
        const insertedErr = await tx`
          INSERT INTO import_row_errors (org_id, import_id, row_number, reason, raw_row)
          VALUES (${envelope.orgId}, ${importId}, ${row.rowNumber}, 'Expected 5 columns: customer_id,order_date,status,product_id,quantity', ${row.raw})
          ON CONFLICT (org_id, import_id, row_number) DO NOTHING
          RETURNING row_number
        `;
        if (insertedErr.length > 0) failedDelta++;
        continue;
      }

      const [customerId, orderDate, status, productId, qtyStr] = cols as [
        string,
        string,
        string,
        string,
        string,
      ];
      const quantity = Number(qtyStr);

      let rowError: string | null = null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) {
        rowError = `Invalid order_date "${orderDate}" (expected YYYY-MM-DD).`;
      } else if (status !== "paid" && status !== "pending") {
        rowError = `Invalid status "${status}" (expected paid or pending).`;
      } else if (!Number.isInteger(quantity) || quantity <= 0) {
        rowError = `Invalid quantity "${qtyStr}" (must be a positive integer).`;
      }

      if (!rowError) {
        const cust = await tx`
          SELECT 1 FROM customers WHERE org_id = ${envelope.orgId} AND customer_id = ${customerId} LIMIT 1
        `;
        if (cust.length === 0) {
          rowError = `Customer "${customerId}" not found.`;
        }
      }

      let unitPrice = 0;
      if (!rowError) {
        const prod = await tx`
          SELECT catalog_price::float AS catalog_price
          FROM products WHERE org_id = ${envelope.orgId} AND product_id = ${productId} AND active = true LIMIT 1
        `;
        if (prod.length === 0) {
          rowError = `Product "${productId}" not found.`;
        } else {
          unitPrice = Number(prod[0]!.catalog_price);
        }
      }

      if (rowError) {
        const insertedErr = await tx`
          INSERT INTO import_row_errors (org_id, import_id, row_number, reason, raw_row)
          VALUES (${envelope.orgId}, ${importId}, ${row.rowNumber}, ${rowError}, ${row.raw})
          ON CONFLICT (org_id, import_id, row_number) DO NOTHING
          RETURNING row_number
        `;
        if (insertedErr.length > 0) failedDelta++;
        continue;
      }

      const importKey = `${importId}:${row.rowNumber}`;
      const orderId = `ORD-${importId.slice(4)}-${row.rowNumber}`;
      const insertedOrder = await tx`
        INSERT INTO orders (org_id, order_id, customer_id, order_date, status, import_key)
        VALUES (${envelope.orgId}, ${orderId}, ${customerId}, ${orderDate}::date, ${status}, ${importKey})
        ON CONFLICT (org_id, import_key) WHERE import_key IS NOT NULL DO NOTHING
        RETURNING order_id
      `;

      if (insertedOrder.length > 0) {
        await tx`
          INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
          VALUES (${envelope.orgId}, ${orderId}, 1, ${productId}, ${quantity}, ${unitPrice})
          ON CONFLICT (org_id, order_id, line_number) DO NOTHING
        `;
        doneDelta++;
      }
    }

    await tx`
      UPDATE imports
      SET
        rows_done = rows_done + ${doneDelta},
        rows_failed = rows_failed + ${failedDelta},
        status = CASE
          WHEN rows_done + ${doneDelta} + rows_failed + ${failedDelta} >= total_rows THEN 'completed'
          ELSE 'processing'
        END,
        updated_at = NOW()
      WHERE org_id = ${envelope.orgId} AND import_id = ${importId}
    `;

    return { status: "processed", done: doneDelta, failed: failedDelta };
  });
}

export async function getImportStatus(
  env: Env,
  tenant: TenantContext,
  importId: string,
) {
  return forTenant(
    env,
    tenant,
    async (tx) => {
      const rows = await tx`
        SELECT
          import_id,
          status,
          total_rows::int AS total_rows,
          rows_done::int AS rows_done,
          rows_failed::int AS rows_failed,
          refusal_reason,
          created_at::text AS created_at,
          updated_at::text AS updated_at
        FROM imports
        WHERE org_id = ${tenant.orgId}
          AND import_id = ${importId}
          AND created_by_user_id = ${tenant.userId}
        LIMIT 1
      `;
      if (rows.length === 0) {
        throw new Error("Import not found.");
      }

      const imp = rows[0]!;
      const errors = await tx`
        SELECT row_number::int AS row_number, reason, raw_row
        FROM import_row_errors
        WHERE org_id = ${tenant.orgId} AND import_id = ${importId}
        ORDER BY row_number ASC
        LIMIT 10
      `;

      return {
        importId: imp.import_id,
        status: imp.status,
        finished: imp.status === "completed" || imp.status === "refused",
        totalRows: imp.total_rows,
        rowsDone: imp.rows_done,
        rowsFailed: imp.rows_failed,
        refusalReason: imp.refusal_reason,
        sampleErrors: errors,
      };
    },
    { seedIfEmpty: false },
  );
}

