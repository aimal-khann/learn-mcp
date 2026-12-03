-- 001: Staging flat spreadsheet (unnormalized, repeating groups & anomalies)
CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE IF NOT EXISTS staging.flat_sales (
  row_id SERIAL PRIMARY KEY,
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  product_names TEXT NOT NULL,
  categories TEXT NOT NULL,
  quantities TEXT NOT NULL,
  unit_prices TEXT NOT NULL,
  order_status TEXT NOT NULL
);

TRUNCATE TABLE staging.flat_sales RESTART IDENTITY;

INSERT INTO staging.flat_sales (
  org_id, order_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_names, categories, quantities, unit_prices, order_status
) VALUES
  -- Multi-product cells (violates 1NF) + old price for Basmati Rice ($45.00)
  ('org_demo', 'ORD-1001', '2025-01-14', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Basmati Rice 25kg, Cooking Oil 5L', 'Grains, Pantry', '4, 3', '45.00, 14.50', 'paid'),
  ('org_demo', 'ORD-1002', '2025-02-08', 'CUST-02', 'Lahore Traders', 'sara@lahoretraders.pk', 'Lahore', 'Green Tea Box 100s', 'Beverages', '6', '12.00', 'paid'),
  -- Update anomaly: Karachi Foods misspelled as 'Karchi'
  ('org_demo', 'ORD-1003', '2025-03-19', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karchi', 'Lentils Red 10kg', 'Grains', '5', '18.00', 'paid'),
  ('org_demo', 'ORD-1004', '2025-04-11', 'CUST-03', 'Islamabad Fresh', 'omar@isbfresh.pk', 'Islamabad', 'Cooking Oil 5L, Whole Wheat Flour 20kg', 'Pantry, Grains', '5, 2', '14.50, 22.00', 'paid'),
  -- Update anomaly: Al-Noor Mart city drifts to 'Rawalpindi' on one row
  ('org_demo', 'ORD-1005', '2025-05-06', 'CUST-04', 'Al-Noor Mart', 'zain@alnoormart.pk', 'Rawalpindi', 'Arabica Coffee 1kg', 'Beverages', '4', '26.00', 'paid'),
  ('org_demo', 'ORD-1006', '2025-06-22', 'CUST-04', 'Al-Noor Mart', 'zain@alnoormart.pk', 'Islamabad', 'Basmati Rice 25kg', 'Grains', '3', '45.00', 'paid'),
  -- Price rises to $48.00 for Basmati Rice from July onward
  ('org_demo', 'ORD-1007', '2025-07-15', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Basmati Rice 25kg, Green Tea Box 100s', 'Grains, Beverages', '6, 4', '48.00, 12.00', 'paid'),
  ('org_demo', 'ORD-1008', '2025-08-09', 'CUST-05', 'Crescent Grocers', 'hina@crescent.pk', 'Karachi', 'Whole Wheat Flour 20kg', 'Grains', '8', '22.00', 'paid'),
  ('org_demo', 'ORD-1009', '2025-09-27', 'CUST-02', 'Lahore Traders', 'sara@lahoretraders.pk', 'Lahore', 'Arabica Coffee 1kg, Cooking Oil 5L', 'Beverages, Pantry', '5, 4', '26.00, 14.50', 'paid'),
  ('org_demo', 'ORD-1010', '2025-10-18', 'CUST-03', 'Islamabad Fresh', 'omar@isbfresh.pk', 'Islamabad', 'Basmati Rice 25kg', 'Grains', '5', '48.00', 'paid'),
  ('org_demo', 'ORD-1011', '2025-11-12', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Arabica Coffee 1kg, Lentils Red 10kg', 'Beverages, Grains', '3, 6', '26.00, 18.00', 'paid'),
  ('org_demo', 'ORD-1012', '2025-12-03', 'CUST-05', 'Crescent Grocers', 'hina@crescent.pk', 'Karachi', 'Basmati Rice 25kg, Cooking Oil 5L', 'Grains, Pantry', '4, 5', '48.00, 14.50', 'paid');

