Live MCP URL: `https://learn-mcp-step-05.aimal-khan.workers.dev/mcp`

# Step 05: Relational Databases & Normal Forms with Neon

## Architecture
- **Auth & Tenants (D1):** `AUTH_DB` (`learn-mcp-auth`) continues to store Better Auth users, sessions, organizations, memberships, and OAuth clients/tokens.
- **Business Sales Data (Neon Postgres):** `DATABASE_URL` connects the Worker to Neon Postgres via `@neondatabase/serverless` (`neon()` HTTP driver in Workers, `Pool` in `db/migrate.mjs` and `db/seed.mjs`).
- **Migrations:** Numbered SQL files in `db/migrations/` are applied once in order and recorded in `schema_migrations`.

---

## Normalization Walkthrough (`staging.flat_sales` → 3NF)

### 0. The Flat Spreadsheet (`001_staging_flat_sales.sql` → `staging.flat_sales`)
Each row represents an order line, repeating customer details (`customer_name`, `customer_email`, `customer_city`) and product details (`product_names`, `categories`, `unit_prices`), with multiple products packed into comma-separated cells.

Anomalies caused by this flat design:
1. **Update anomaly:** Updating `Karachi Foods`'s city requires touching every row for that customer; missing one row leaves `'Karachi'` on some rows and `'Karchi'` on another (and `Al-Noor Mart` drifts between `'Islamabad'` and `'Rawalpindi'`).
2. **Insert anomaly:** You cannot add a new product or category to the catalog until a customer actually buys it in an order.
3. **Delete anomaly:** Deleting the only order that mentions a product or customer erases that product or customer from the database completely.

---

### 1. First Normal Form — 1NF (`002_1nf_sales.sql` → `staging.sales_1nf`)
- **Rule:** Every cell holds a single atomic value; no repeating groups.
- **What broke it:** `product_names`, `categories`, `quantities`, and `unit_prices` held comma-separated lists like `'Basmati Rice 25kg, Cooking Oil 5L'`.
- **Fix:** Split every multi-product order into one row per `(org_id, order_id, line_number)` with atomic columns.

---

### 2. Second Normal Form — 2NF (`003_2nf_sales.sql` → `staging.orders_2nf`, `staging.order_items_2nf`)
- **Rule:** Every non-key column must depend on the **entire** composite primary key `(org_id, order_id, line_number)`, not just part of it.
- **What broke it:** `order_date`, `customer_id`, `customer_name`, `customer_email`, `customer_city`, and `order_status` depend only on `(org_id, order_id)`, not on `line_number`.
- **Fix:** Move order-header and customer columns to `staging.orders_2nf(org_id, order_id)` and keep line-level columns in `staging.order_items_2nf(org_id, order_id, line_number)`.

---

### 3. Third Normal Form — 3NF (`004_3nf_sales.sql`)
- **Rule:** No non-key column depends on another non-key column (eliminate transitive dependencies). Every fact lives in one table.
- **What broke it:**
  - `customer_name`, `customer_email`, `customer_city` depend on `customer_id`, not `order_id`.
  - `product_name`, `catalog_price`, `category_id` depend on `product_id`, not `(order_id, line_number)`.
  - `category_name` depends on `category_id`, not `product_id`.
- **Fix:** Split into 5 tenant-scoped tables: `customers`, `categories`, `products`, `orders`, `order_items`.
- **Intentional copy on purpose:** `order_items.unit_price` is deliberately kept on `order_items` (even though `products.catalog_price` exists) because historical invoices must keep the price paid at the time of sale (e.g., Basmati Rice sold at `$45.00` before its catalog price increased to `$48.00`).
- **Tenant isolation in every key:** Every primary key and foreign key includes `org_id` (e.g., `PRIMARY KEY (org_id, order_id)` and `FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)`), so Postgres enforces that no row can ever reference another company's data.

---

## Entity-Relationship Diagram (3NF)

```mermaid
erDiagram
  customers ||--o{ orders : "places (org_id, customer_id)"
  orders ||--|{ order_items : "contains (org_id, order_id)"
  categories ||--o{ products : "groups (org_id, category_id)"
  products ||--o{ order_items : "sold_as (org_id, product_id)"

  customers {
    text org_id PK
    text customer_id PK
    text name
    text email
    text city
  }

  categories {
    text org_id PK
    text category_id PK
    text name
  }

  products {
    text org_id PK
    text product_id PK
    text category_id FK
    text name
    text sku
    numeric catalog_price
  }

  orders {
    text org_id PK
    text order_id PK
    text customer_id FK
    date order_date
    text status
  }

  order_items {
    text org_id PK
    text order_id PK
    int line_number PK
    text product_id FK
    int quantity
    numeric unit_price
  }
```


## Reflection
- **What I learned:** Normalizing flat spreadsheets into 1NF, 2NF, and 3NF with org_id in every key eliminates update, insert, and delete anomalies.
- **What was hard & how I fixed it:** Keeping fixed parameterized SQL queries safe from model-supplied raw SQL while preserving historical unit_price on order lines.
- **What I'll learn next:** Adding Cloudflare Hyperdrive, least-privilege roles, and Forced Row-Level Security.
