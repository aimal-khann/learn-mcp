import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

export const BUSINESS_QUESTIONS = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "sales_by_city",
  "average_order_value",
  "repeat_customers",
  "low_performing_products",
  "order_volume_trend",
  "customer_order_history",
] as const;

export type BusinessQuestion = (typeof BUSINESS_QUESTIONS)[number];

export const COMPARE_QUESTIONS = [
  "customer_cities",
  "revenue_by_product",
  "total_revenue",
] as const;

export type CompareQuestion = (typeof COMPARE_QUESTIONS)[number];

export function createSql(databaseUrl: string) {
  return neon(databaseUrl);
}

/**
 * Ensures the caller's company (orgId) has sample 3NF sales data seeded from 'org_demo'
 * on first access, while keeping every row strictly isolated by org_id.
 */
export async function ensureOrgSeeded(
  sql: NeonQueryFunction<false, false>,
  orgId: string,
): Promise<void> {
  const existing = await sql`
    SELECT 1 AS ok FROM orders WHERE org_id = ${orgId} LIMIT 1
  `;
  if (existing.length > 0) return;

  await sql`
    INSERT INTO customers (org_id, customer_id, name, email, city)
    SELECT ${orgId}, customer_id, name, email, city
    FROM customers WHERE org_id = 'org_demo'
    ON CONFLICT (org_id, customer_id) DO NOTHING
  `;
  await sql`
    INSERT INTO categories (org_id, category_id, name)
    SELECT ${orgId}, category_id, name
    FROM categories WHERE org_id = 'org_demo'
    ON CONFLICT (org_id, category_id) DO NOTHING
  `;
  await sql`
    INSERT INTO products (org_id, product_id, category_id, name, sku, catalog_price, active)
    SELECT ${orgId}, product_id, category_id, name, sku, catalog_price, active
    FROM products WHERE org_id = 'org_demo'
    ON CONFLICT (org_id, product_id) DO NOTHING
  `;
  await sql`
    INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
    SELECT ${orgId}, order_id, customer_id, order_date, status
    FROM orders WHERE org_id = 'org_demo'
    ON CONFLICT (org_id, order_id) DO NOTHING
  `;
  await sql`
    INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
    SELECT ${orgId}, order_id, line_number, product_id, quantity, unit_price
    FROM order_items WHERE org_id = 'org_demo'
    ON CONFLICT (org_id, order_id, line_number) DO NOTHING
  `;
}

export async function describeSchema(sql: NeonQueryFunction<false, false>) {
  const columns = await sql`
    SELECT
      c.table_schema,
      c.table_name,
      c.column_name,
      c.data_type,
      c.is_nullable
    FROM information_schema.columns c
    WHERE c.table_schema IN ('public', 'staging')
      AND c.table_name IN (
        'customers', 'categories', 'products', 'orders', 'order_items',
        'flat_sales', 'sales_1nf', 'orders_2nf', 'order_items_2nf'
      )
    ORDER BY
      CASE WHEN c.table_schema = 'public' THEN 0 ELSE 1 END,
      c.table_name,
      c.ordinal_position
  `;

  const constraints = await sql`
    SELECT
      tc.table_schema,
      tc.table_name,
      tc.constraint_name,
      tc.constraint_type
    FROM information_schema.table_constraints tc
    WHERE tc.table_schema IN ('public', 'staging')
      AND tc.table_name IN (
        'customers', 'categories', 'products', 'orders', 'order_items'
      )
    ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name
  `;

  return {
    normalFormSummary: {
      "1NF": "staging.sales_1nf removes comma-separated multi-product cells so every column holds one atomic value.",
      "2NF": "staging.orders_2nf and staging.order_items_2nf remove partial dependencies on the composite key (org_id, order_id, line_number).",
      "3NF": "public.{customers, categories, products, orders, order_items} remove transitive dependencies; every key includes org_id for tenant isolation.",
      copyOnPurpose: "order_items.unit_price is intentionally copied at sale time so historical invoices do not change when products.catalog_price changes.",
    },
    columns,
    constraints,
  };
}

export async function answerBusinessQuestion(
  sql: NeonQueryFunction<false, false>,
  orgId: string,
  question: BusinessQuestion,
  limit = 10,
) {
  await ensureOrgSeeded(sql, orgId);

  switch (question) {
    case "monthly_revenue":
      return sql`
        SELECT
          TO_CHAR(o.order_date, 'YYYY-MM') AS month,
          COUNT(DISTINCT o.order_id)::int AS order_count,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS revenue
        FROM orders o
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE o.org_id = ${orgId} AND o.status = 'paid'
        GROUP BY 1
        ORDER BY 1
        LIMIT ${limit}
      `;

    case "top_products":
      return sql`
        SELECT
          p.product_id,
          p.name AS product_name,
          c.name AS category,
          SUM(oi.quantity)::int AS units_sold,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS revenue
        FROM order_items oi
        JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
        JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
        JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
        WHERE o.org_id = ${orgId} AND o.status = 'paid'
        GROUP BY p.product_id, p.name, c.name
        ORDER BY revenue DESC
        LIMIT ${limit}
      `;

    case "best_customers":
      return sql`
        SELECT
          cu.customer_id,
          cu.name AS customer_name,
          cu.city,
          COUNT(DISTINCT o.order_id)::int AS orders_placed,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS total_spend
        FROM customers cu
        JOIN orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE cu.org_id = ${orgId} AND o.status = 'paid'
        GROUP BY cu.customer_id, cu.name, cu.city
        ORDER BY total_spend DESC
        LIMIT ${limit}
      `;

    case "revenue_by_category":
      return sql`
        SELECT
          c.name AS category,
          COUNT(DISTINCT oi.order_id)::int AS orders_count,
          SUM(oi.quantity)::int AS units_sold,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS revenue
        FROM categories c
        JOIN products p ON p.org_id = c.org_id AND p.category_id = c.category_id
        JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
        JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
        WHERE c.org_id = ${orgId} AND o.status = 'paid'
        GROUP BY c.name
        ORDER BY revenue DESC
        LIMIT ${limit}
      `;

    case "sales_by_city":
      return sql`
        SELECT
          cu.city,
          COUNT(DISTINCT o.order_id)::int AS orders_count,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS revenue
        FROM customers cu
        JOIN orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE cu.org_id = ${orgId} AND o.status = 'paid'
        GROUP BY cu.city
        ORDER BY revenue DESC
        LIMIT ${limit}
      `;

    case "average_order_value":
      return sql`
        WITH order_totals AS (
          SELECT
            o.order_id,
            SUM(oi.quantity * oi.unit_price) AS order_total
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = ${orgId} AND o.status = 'paid'
          GROUP BY o.order_id
        )
        SELECT
          COUNT(*)::int AS paid_orders,
          ROUND(AVG(order_total), 2)::float AS average_order_value,
          ROUND(MIN(order_total), 2)::float AS min_order_value,
          ROUND(MAX(order_total), 2)::float AS max_order_value,
          ROUND(SUM(order_total), 2)::float AS total_revenue
        FROM order_totals
      `;

    case "repeat_customers":
      return sql`
        SELECT
          cu.customer_id,
          cu.name AS customer_name,
          cu.city,
          COUNT(DISTINCT o.order_id)::int AS order_count
        FROM customers cu
        JOIN orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
        WHERE cu.org_id = ${orgId}
        GROUP BY cu.customer_id, cu.name, cu.city
        HAVING COUNT(DISTINCT o.order_id) > 1
        ORDER BY order_count DESC, cu.name
        LIMIT ${limit}
      `;

    case "low_performing_products":
      return sql`
        SELECT
          p.product_id,
          p.name AS product_name,
          p.catalog_price::float AS catalog_price,
          COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
          ROUND(COALESCE(SUM(oi.quantity * oi.unit_price), 0), 2)::float AS revenue
        FROM products p
        LEFT JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
        WHERE p.org_id = ${orgId}
        GROUP BY p.product_id, p.name, p.catalog_price
        ORDER BY revenue ASC
        LIMIT ${limit}
      `;

    case "order_volume_trend":
      return sql`
        SELECT
          TO_CHAR(o.order_date, 'YYYY-MM') AS month,
          COUNT(DISTINCT o.order_id)::int AS orders_count,
          SUM(oi.quantity)::int AS total_units
        FROM orders o
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE o.org_id = ${orgId}
        GROUP BY 1
        ORDER BY 1
        LIMIT ${limit}
      `;

    case "customer_order_history":
      return sql`
        SELECT
          o.order_id,
          o.order_date::text AS order_date,
          cu.name AS customer_name,
          cu.city,
          p.name AS product_name,
          oi.quantity,
          oi.unit_price::float AS unit_price,
          ROUND(oi.quantity * oi.unit_price, 2)::float AS line_total
        FROM orders o
        JOIN customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
        WHERE o.org_id = ${orgId}
        ORDER BY o.order_date DESC, oi.line_number ASC
        LIMIT ${limit}
      `;
  }
}

export async function compareDesigns(
  sql: NeonQueryFunction<false, false>,
  orgId: string,
  question: CompareQuestion,
) {
  await ensureOrgSeeded(sql, orgId);

  switch (question) {
    case "customer_cities": {
      const flat = await sql`
        SELECT
          customer_name,
          ARRAY_AGG(DISTINCT customer_city ORDER BY customer_city) AS cities_in_flat_sheet,
          COUNT(DISTINCT customer_city)::int AS distinct_city_count
        FROM staging.flat_sales
        WHERE org_id = 'org_demo'
        GROUP BY customer_name
        ORDER BY distinct_city_count DESC, customer_name
      `;
      const normalized = await sql`
        SELECT name AS customer_name, city
        FROM customers
        WHERE org_id = ${orgId}
        ORDER BY name
      `;
      return {
        question,
        flatDesignResult: flat,
        normalized3nfResult: normalized,
        anomalyExplanation:
          "In staging.flat_sales, customer_city is repeated on every order row, causing update anomalies: Karachi Foods appears as both 'Karachi' and 'Karchi', and Al-Noor Mart appears as both 'Islamabad' and 'Rawalpindi'. In 3NF, city lives once in customers(org_id, customer_id).",
      };
    }

    case "revenue_by_product": {
      const flat = await sql`
        SELECT
          product_names AS raw_product_cell,
          quantities AS raw_quantities_cell,
          unit_prices AS raw_prices_cell
        FROM staging.flat_sales
        WHERE org_id = 'org_demo' AND product_names LIKE '%,%'
        ORDER BY order_id
      `;
      const normalized = await sql`
        SELECT
          p.name AS product_name,
          p.catalog_price::float AS current_catalog_price,
          SUM(oi.quantity)::int AS units_sold,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS exact_historical_revenue
        FROM products p
        JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
        WHERE p.org_id = ${orgId}
        GROUP BY p.product_id, p.name, p.catalog_price
        ORDER BY exact_historical_revenue DESC
      `;
      return {
        question,
        flatDesignResult: flat,
        normalized3nfResult: normalized,
        anomalyExplanation:
          "staging.flat_sales violates 1NF by packing multiple comma-separated products, quantities, and prices into single cells, making SQL SUM/GROUP BY impossible without string splitting. In 3NF, order_items stores one product per row with its exact historical unit_price.",
      };
    }

    case "total_revenue": {
      const flat = await sql`
        WITH split_lines AS (
          SELECT
            order_id,
            unnest(string_to_array(quantities, ','))::int AS qty,
            unnest(string_to_array(unit_prices, ','))::numeric AS price
          FROM staging.flat_sales
          WHERE org_id = 'org_demo'
        )
        SELECT
          COUNT(DISTINCT order_id)::int AS orders_count,
          ROUND(SUM(qty * price), 2)::float AS revenue_from_flat_split
        FROM split_lines
      `;
      const normalized = await sql`
        SELECT
          COUNT(DISTINCT o.order_id)::int AS orders_count,
          ROUND(SUM(oi.quantity * oi.unit_price), 2)::float AS revenue_using_order_unit_price,
          ROUND(SUM(oi.quantity * p.catalog_price), 2)::float AS revenue_if_wrongly_using_catalog_price
        FROM orders o
        JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
        WHERE o.org_id = ${orgId} AND o.status = 'paid'
      `;
      return {
        question,
        flatDesignResult: flat,
        normalized3nfResult: normalized,
        anomalyExplanation:
          "Notice the two numbers in normalized3nfResult: using order_items.unit_price (the intentional copy at sale time) gives the true historical revenue, whereas multiplying by products.catalog_price overstates earlier Basmati Rice orders that were sold at $45.00 before the price rose to $48.00.",
      };
    }
  }
}

