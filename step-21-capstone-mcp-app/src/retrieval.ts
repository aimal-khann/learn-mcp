import { embedTexts, toPgVector } from "./embed";
import type { Env } from "./env";
import type { TxSql } from "./inventory";

export const DEFAULT_SIMILARITY_THRESHOLD = 0.42;

export const SAMPLE_SUPPLIER_DOCS = [
  {
    documentId: "indus-grains-terms",
    title: "Indus Valley Grains — Supply & Return Terms",
    lines: [
      "Minimum reorder quantity for Basmati Rice 25kg (SKU-101) is 10 sacks per purchase order.",
      "Damaged or torn grain sacks reported within 48 hours of delivery receive a 100% credit note.",
      "Standard lead time is 5 business days; expedited 48-hour delivery adds a 6% freight surcharge.",
    ],
  },
  {
    documentId: "lahore-oils-terms",
    title: "Lahore Edible Oils — Delivery & Storage Policy",
    lines: [
      "Cooking Oil 5L (SKU-102) must be stored below 30°C away from direct sunlight.",
      "Net 30 payment terms apply to all approved distributors with at least 2 completed purchase orders.",
      "Unopened sealed jerrycans may be returned within 14 days subject to a 5% restocking fee.",
    ],
  },
  {
    documentId: "karachi-roast-terms",
    title: "Karachi Beverage & Roast — Lead Time & Quality",
    lines: [
      "Green Tea Box 100s (SKU-103) and Arabica Coffee 1kg (SKU-106) ship on Cash on Delivery (COD) terms.",
      "Roast freshness is guaranteed for 6 months from the dispatch date on the packing slip.",
    ],
  },
] as const;

export async function ensureSupplierDocsSeeded(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
): Promise<void> {
  const existing = await tx`
    SELECT 1 AS ok FROM supplier_terms_passages WHERE org_id = ${orgId} LIMIT 1
  `;
  if (existing.length > 0) return;

  for (const doc of SAMPLE_SUPPLIER_DOCS) {
    const vectors = await embedTexts(env, [...doc.lines]);
    for (let i = 0; i < doc.lines.length; i++) {
      const pgVec = toPgVector(vectors[i]!);
      await tx`
        INSERT INTO supplier_terms_passages (org_id, document_id, title, line_number, content, embedding)
        VALUES (${orgId}, ${doc.documentId}, ${doc.title}, ${i + 1}, ${doc.lines[i]!}, ${pgVec}::vector)
        ON CONFLICT (org_id, document_id, line_number) DO NOTHING
      `;
    }
  }

  const prods = await tx<Array<{ sku: string; description: string }>>`
    SELECT sku, description FROM inventory_products WHERE org_id = ${orgId} AND embedding IS NULL
  `;
  if (prods.length > 0) {
    const vectors = await embedTexts(
      env,
      prods.map((p) => p.description || p.sku),
    );
    for (let i = 0; i < prods.length; i++) {
      const pgVec = toPgVector(vectors[i]!);
      await tx`
        UPDATE inventory_products
        SET embedding = ${pgVec}::vector
        WHERE org_id = ${orgId} AND sku = ${prods[i]!.sku}
      `;
    }
  }
}

export async function searchSupplierTerms(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
  query: string,
  threshold = DEFAULT_SIMILARITY_THRESHOLD,
) {
  await ensureSupplierDocsSeeded(tx, env, orgId);
  const [queryVec] = await embedTexts(env, [query]);
  const pgVec = toPgVector(queryVec!);

  const rows = await tx`
    SELECT
      document_id,
      title,
      line_number,
      content,
      ROUND((1 - (embedding <=> ${pgVec}::vector))::numeric, 4)::float AS similarity
    FROM supplier_terms_passages
    WHERE org_id = ${orgId}
    ORDER BY embedding <=> ${pgVec}::vector ASC
    LIMIT 3
  `;

  const topSimilarity = (rows[0] as { similarity?: number } | undefined)?.similarity ?? 0;
  if (rows.length === 0 || topSimilarity < threshold) {
    return {
      abstained: true,
      threshold,
      topSimilarity,
      passages: [],
      message:
        "No supplier terms passage met the similarity threshold. Tell the user clearly that the supplier terms do not cover this question.",
    };
  }

  return {
    abstained: false,
    threshold,
    topSimilarity,
    passages: rows,
  };
}

export async function findInventoryByMeaning(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
  query: string,
) {
  await ensureSupplierDocsSeeded(tx, env, orgId);
  const [queryVec] = await embedTexts(env, [query]);
  const pgVec = toPgVector(queryVec!);

  const rows = await tx`
    SELECT
      sku,
      name,
      category,
      on_hand,
      reorder_point,
      unit_cost::float8 AS unit_cost,
      description,
      ROUND((1 - (embedding <=> ${pgVec}::vector))::numeric, 4)::float AS similarity
    FROM inventory_products
    WHERE org_id = ${orgId} AND embedding IS NOT NULL
    ORDER BY embedding <=> ${pgVec}::vector ASC
    LIMIT 5
  `;
  return rows;
}
