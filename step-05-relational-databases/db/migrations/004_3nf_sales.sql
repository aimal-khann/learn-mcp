-- 004: Third Normal Form (3NF) - remove transitive dependencies, tenant-scoped keys, intentional unit_price copy
CREATE TABLE IF NOT EXISTS customers (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  customer_id TEXT NOT NULL CHECK (length(trim(customer_id)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email TEXT NOT NULL CHECK (length(trim(email)) > 0),
  city TEXT NOT NULL CHECK (length(trim(city)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE IF NOT EXISTS categories (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  category_id TEXT NOT NULL CHECK (length(trim(category_id)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS products (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  product_id TEXT NOT NULL CHECK (length(trim(product_id)) > 0),
  category_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  sku TEXT NOT NULL CHECK (length(trim(sku)) > 0),
  catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, sku),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE IF NOT EXISTS orders (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  order_id TEXT NOT NULL CHECK (length(trim(order_id)) > 0),
  customer_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('paid', 'pending', 'refunded')),
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE IF NOT EXISTS order_items (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  order_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  -- Copy on purpose: preserves sale price at time of order even when products.catalog_price changes
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_number),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

-- Seed canonical demo company ('org_demo') from 2NF staging tables
INSERT INTO customers (org_id, customer_id, name, email, city)
SELECT DISTINCT org_id, customer_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf
ON CONFLICT (org_id, customer_id) DO NOTHING;

INSERT INTO categories (org_id, category_id, name)
SELECT DISTINCT org_id, category_id, category_name
FROM staging.order_items_2nf
ON CONFLICT (org_id, category_id) DO NOTHING;

INSERT INTO products (org_id, product_id, category_id, name, sku, catalog_price)
SELECT DISTINCT
  org_id,
  product_id,
  category_id,
  product_name,
  'SKU-' || product_id,
  catalog_price
FROM staging.order_items_2nf
ON CONFLICT (org_id, product_id) DO NOTHING;

INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
SELECT org_id, order_id, customer_id, order_date, order_status
FROM staging.orders_2nf
ON CONFLICT (org_id, order_id) DO NOTHING;

INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
SELECT org_id, order_id, line_number, product_id, quantity, unit_price
FROM staging.order_items_2nf
ON CONFLICT (org_id, order_id, line_number) DO NOTHING;

