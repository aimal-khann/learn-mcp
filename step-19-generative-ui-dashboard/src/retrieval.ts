import { embedTexts, toPgVector } from "./embed";
import type { Env } from "./env";
import type { TxSql } from "./sales";

export const DEFAULT_SIMILARITY_THRESHOLD = 0.42;

export const SAMPLE_POLICIES = [
  {
    documentId: "discount-policy",
    title: "Sales Discount Policy",
    lines: [
      "Standard orders receive 0% discount unless approved under volume tiers.",
      "New customers may receive up to 10% introductory discount on their first paid order; 15% requires VP Sales approval.",
      "Bulk orders over $2,000 qualify for an automatic 8% volume discount.",
      "Seasonal promotional discounts cannot be combined with bulk tier discounts.",
    ],
  },
  {
    documentId: "returns-policy",
    title: "Returns & Refunds Policy",
    lines: [
      "Unopened dry goods and sealed beverages may be returned within 14 days of delivery with the original invoice.",
      "Opened perishable items (such as opened rice bags, cooking oil, or coffee) cannot be returned unless spoiled or damaged on arrival.",
      "Damaged-on-arrival claims require photo proof within 48 hours of delivery for a full credit note.",
      "Approved refunds are issued within 5 business days to the original payment method.",
    ],
  },
  {
    documentId: "credit-terms",
    title: "Credit & Payment Terms",
    lines: [
      "New distributor accounts start on Cash on Delivery (COD) or prepayment terms for their first three orders.",
      "Verified repeat customers with at least 3 paid orders qualify for Net 15 payment terms up to $5,000.",
      "Overdue invoices beyond 30 days incur a 1.5% monthly late fee and pause new credit shipments.",
    ],
  },
] as const;

export const PRODUCT_DESCRIPTIONS: Record<string, string> = {
  "PROD-01": "Long-grain aged Basmati Rice in 25kg wholesale sacks for restaurants and grocers.",
  "PROD-02": "Refined vegetable Cooking Oil in 5L commercial jerrycans for kitchens and bakeries.",
  "PROD-03": "Premium loose-leaf Green Tea Box 100 tea bags, antioxidant-rich beverage.",
  "PROD-04": "Split Red Lentils (Masoor) 10kg dry staple bag, high-protein pantry grain.",
  "PROD-05": "Stone-ground Whole Wheat Flour 20kg sack for bakeries and flatbreads.",
  "PROD-06": "Single-origin roasted Arabica Coffee 1kg whole beans for cafes and offices.",
};

export async function ensureRetrievalSeeded(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
): Promise<void> {
  const existing = await tx`
    SELECT 1 AS ok FROM policy_passages WHERE org_id = ${orgId} LIMIT 1
  `;
  if (existing.length > 0) return;

  for (const doc of SAMPLE_POLICIES) {
    await addPolicyDocument(
      tx,
      env,
      orgId,
      doc.documentId,
      doc.title,
      doc.lines.join("\n"),
    );
  }

  // Embed product descriptions for semantic product search
  const entries = Object.entries(PRODUCT_DESCRIPTIONS);
  const vectors = await embedTexts(
    env,
    entries.map(([, desc]) => desc),
  );
  for (let i = 0; i < entries.length; i++) {
    const [productId, desc] = entries[i]!;
    const pgVec = toPgVector(vectors[i]!);
    await tx`
      UPDATE products
      SET description = ${desc}, embedding = ${pgVec}::vector
      WHERE org_id = ${orgId} AND product_id = ${productId}
    `;
  }
}

export async function addPolicyDocument(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
  documentId: string,
  title: string,
  content: string,
) {
  if (content.length > 20_000) {
    throw new Error("Document is too large (maximum 20,000 characters).");
  }
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    throw new Error("Document must contain at least one non-empty rule line.");
  }
  if (lines.length > 100) {
    throw new Error("Document has too many lines (maximum 100 rule lines).");
  }

  const vectors = await embedTexts(env, lines);

  await tx`
    INSERT INTO policy_documents (org_id, document_id, title, updated_at)
    VALUES (${orgId}, ${documentId}, ${title}, NOW())
    ON CONFLICT (org_id, document_id)
    DO UPDATE SET title = EXCLUDED.title, updated_at = NOW()
  `;

  await tx`
    DELETE FROM policy_passages
    WHERE org_id = ${orgId} AND document_id = ${documentId}
  `;

  for (let i = 0; i < lines.length; i++) {
    const pgVec = toPgVector(vectors[i]!);
    await tx`
      INSERT INTO policy_passages (org_id, document_id, line_number, content, embedding)
      VALUES (${orgId}, ${documentId}, ${i + 1}, ${lines[i]!}, ${pgVec}::vector)
    `;
  }

  return {
    documentId,
    title,
    passageCount: lines.length,
  };
}

export async function searchSalesPolicy(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
  query: string,
  threshold = DEFAULT_SIMILARITY_THRESHOLD,
) {
  await ensureRetrievalSeeded(tx, env, orgId);
  const [queryVec] = await embedTexts(env, [query]);
  const pgVec = toPgVector(queryVec!);

  const rows = await tx`
    SELECT
      pp.document_id,
      pd.title,
      pp.line_number,
      pp.content,
      ROUND((1 - (pp.embedding <=> ${pgVec}::vector))::numeric, 4)::float AS similarity
    FROM policy_passages pp
    JOIN policy_documents pd
      ON pd.org_id = pp.org_id AND pd.document_id = pp.document_id
    WHERE pp.org_id = ${orgId}
    ORDER BY pp.embedding <=> ${pgVec}::vector ASC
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
        "No policy passage met the similarity threshold. Tell the user clearly that the company's policy documents do not cover this question.",
    };
  }

  return {
    abstained: false,
    threshold,
    topSimilarity,
    passages: rows,
  };
}

export async function findProducts(
  tx: TxSql,
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  orgId: string,
  query: string,
  limit = 5,
) {
  await ensureRetrievalSeeded(tx, env, orgId);
  const [queryVec] = await embedTexts(env, [query]);
  const pgVec = toPgVector(queryVec!);

  return tx`
    SELECT
      product_id,
      name,
      sku,
      description,
      catalog_price::float AS catalog_price,
      ROUND((1 - (embedding <=> ${pgVec}::vector))::numeric, 4)::float AS similarity
    FROM products
    WHERE org_id = ${orgId}
      AND active = true
      AND embedding IS NOT NULL
    ORDER BY embedding <=> ${pgVec}::vector ASC
    LIMIT ${Math.min(Math.max(limit, 1), 10)}
  `;
}

