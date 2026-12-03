-- 002: First Normal Form (1NF) - atomic values, one product per row, no repeating groups
CREATE TABLE IF NOT EXISTS staging.sales_1nf (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  order_date DATE NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category_id TEXT NOT NULL,
  category_name TEXT NOT NULL,
  catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  order_status TEXT NOT NULL,
  PRIMARY KEY (org_id, order_id, line_number)
);

TRUNCATE TABLE staging.sales_1nf;

INSERT INTO staging.sales_1nf (
  org_id, order_id, line_number, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_id, product_name, category_id, category_name,
  catalog_price, unit_price, quantity, order_status
) VALUES
  ('org_demo', 'ORD-1001', 1, '2025-01-14', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-01', 'Basmati Rice 25kg', 'CAT-01', 'Grains', 48.00, 45.00, 4, 'paid'),
  ('org_demo', 'ORD-1001', 2, '2025-01-14', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-02', 'Cooking Oil 5L', 'CAT-02', 'Pantry', 14.50, 14.50, 3, 'paid'),
  ('org_demo', 'ORD-1002', 1, '2025-02-08', 'CUST-02', 'Lahore Traders', 'sara@lahoretraders.pk', 'Lahore', 'PROD-03', 'Green Tea Box 100s', 'CAT-03', 'Beverages', 12.00, 12.00, 6, 'paid'),
  ('org_demo', 'ORD-1003', 1, '2025-03-19', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-04', 'Lentils Red 10kg', 'CAT-01', 'Grains', 18.00, 18.00, 5, 'paid'),
  ('org_demo', 'ORD-1004', 1, '2025-04-11', 'CUST-03', 'Islamabad Fresh', 'omar@isbfresh.pk', 'Islamabad', 'PROD-02', 'Cooking Oil 5L', 'CAT-02', 'Pantry', 14.50, 14.50, 5, 'paid'),
  ('org_demo', 'ORD-1004', 2, '2025-04-11', 'CUST-03', 'Islamabad Fresh', 'omar@isbfresh.pk', 'Islamabad', 'PROD-05', 'Whole Wheat Flour 20kg', 'CAT-01', 'Grains', 22.00, 22.00, 2, 'paid'),
  ('org_demo', 'ORD-1005', 1, '2025-05-06', 'CUST-04', 'Al-Noor Mart', 'zain@alnoormart.pk', 'Islamabad', 'PROD-06', 'Arabica Coffee 1kg', 'CAT-03', 'Beverages', 26.00, 26.00, 4, 'paid'),
  ('org_demo', 'ORD-1006', 1, '2025-06-22', 'CUST-04', 'Al-Noor Mart', 'zain@alnoormart.pk', 'Islamabad', 'PROD-01', 'Basmati Rice 25kg', 'CAT-01', 'Grains', 48.00, 45.00, 3, 'paid'),
  ('org_demo', 'ORD-1007', 1, '2025-07-15', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-01', 'Basmati Rice 25kg', 'CAT-01', 'Grains', 48.00, 48.00, 6, 'paid'),
  ('org_demo', 'ORD-1007', 2, '2025-07-15', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-03', 'Green Tea Box 100s', 'CAT-03', 'Beverages', 12.00, 12.00, 4, 'paid'),
  ('org_demo', 'ORD-1008', 1, '2025-08-09', 'CUST-05', 'Crescent Grocers', 'hina@crescent.pk', 'Karachi', 'PROD-05', 'Whole Wheat Flour 20kg', 'CAT-01', 'Grains', 22.00, 22.00, 8, 'paid'),
  ('org_demo', 'ORD-1009', 1, '2025-09-27', 'CUST-02', 'Lahore Traders', 'sara@lahoretraders.pk', 'Lahore', 'PROD-06', 'Arabica Coffee 1kg', 'CAT-03', 'Beverages', 26.00, 26.00, 5, 'paid'),
  ('org_demo', 'ORD-1009', 2, '2025-09-27', 'CUST-02', 'Lahore Traders', 'sara@lahoretraders.pk', 'Lahore', 'PROD-02', 'Cooking Oil 5L', 'CAT-02', 'Pantry', 14.50, 14.50, 4, 'paid'),
  ('org_demo', 'ORD-1010', 1, '2025-10-18', 'CUST-03', 'Islamabad Fresh', 'omar@isbfresh.pk', 'Islamabad', 'PROD-01', 'Basmati Rice 25kg', 'CAT-01', 'Grains', 48.00, 48.00, 5, 'paid'),
  ('org_demo', 'ORD-1011', 1, '2025-11-12', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-06', 'Arabica Coffee 1kg', 'CAT-03', 'Beverages', 26.00, 26.00, 3, 'paid'),
  ('org_demo', 'ORD-1011', 2, '2025-11-12', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'PROD-04', 'Lentils Red 10kg', 'CAT-01', 'Grains', 18.00, 18.00, 6, 'paid'),
  ('org_demo', 'ORD-1012', 1, '2025-12-03', 'CUST-05', 'Crescent Grocers', 'hina@crescent.pk', 'Karachi', 'PROD-01', 'Basmati Rice 25kg', 'CAT-01', 'Grains', 48.00, 48.00, 4, 'paid'),
  ('org_demo', 'ORD-1012', 2, '2025-12-03', 'CUST-05', 'Crescent Grocers', 'hina@crescent.pk', 'Karachi', 'PROD-02', 'Cooking Oil 5L', 'CAT-02', 'Pantry', 14.50, 14.50, 5, 'paid');

