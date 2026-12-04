-- 003: Second Normal Form (2NF) - remove partial dependencies on (org_id, order_id, line_number)
CREATE TABLE IF NOT EXISTS staging.orders_2nf (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  order_status TEXT NOT NULL,
  PRIMARY KEY (org_id, order_id)
);

CREATE TABLE IF NOT EXISTS staging.order_items_2nf (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category_id TEXT NOT NULL,
  category_name TEXT NOT NULL,
  catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, line_number),
  FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf (org_id, order_id) ON DELETE CASCADE
);

TRUNCATE TABLE staging.order_items_2nf, staging.orders_2nf;

INSERT INTO staging.orders_2nf (
  org_id, order_id, order_date, customer_id, customer_name, customer_email, customer_city, order_status
)
SELECT DISTINCT
  org_id, order_id, order_date, customer_id, customer_name, customer_email, customer_city, order_status
FROM staging.sales_1nf;

INSERT INTO staging.order_items_2nf (
  org_id, order_id, line_number, product_id, product_name, category_id, category_name, catalog_price, unit_price, quantity
)
SELECT
  org_id, order_id, line_number, product_id, product_name, category_id, category_name, catalog_price, unit_price, quantity
FROM staging.sales_1nf;

