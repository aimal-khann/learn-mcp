export const SAMPLE_CATEGORIES = [
  { category_id: "CAT-01", name: "Grains" },
  { category_id: "CAT-02", name: "Pantry" },
  { category_id: "CAT-03", name: "Beverages" },
] as const;

export const SAMPLE_CUSTOMERS = [
  { customer_id: "CUST-01", name: "Karachi Foods", email: "ali@karachifoods.pk", city: "Karachi" },
  { customer_id: "CUST-02", name: "Lahore Traders", email: "sara@lahoretraders.pk", city: "Lahore" },
  { customer_id: "CUST-03", name: "Islamabad Fresh", email: "omar@isbfresh.pk", city: "Islamabad" },
  { customer_id: "CUST-04", name: "Al-Noor Mart", email: "zain@alnoormart.pk", city: "Islamabad" },
  { customer_id: "CUST-05", name: "Crescent Grocers", email: "hina@crescent.pk", city: "Karachi" },
] as const;

export const SAMPLE_PRODUCTS = [
  { product_id: "PROD-01", category_id: "CAT-01", name: "Basmati Rice 25kg", sku: "SKU-PROD-01", catalog_price: 48.0 },
  { product_id: "PROD-02", category_id: "CAT-02", name: "Cooking Oil 5L", sku: "SKU-PROD-02", catalog_price: 14.5 },
  { product_id: "PROD-03", category_id: "CAT-03", name: "Green Tea Box 100s", sku: "SKU-PROD-03", catalog_price: 12.0 },
  { product_id: "PROD-04", category_id: "CAT-01", name: "Lentils Red 10kg", sku: "SKU-PROD-04", catalog_price: 18.0 },
  { product_id: "PROD-05", category_id: "CAT-01", name: "Whole Wheat Flour 20kg", sku: "SKU-PROD-05", catalog_price: 22.0 },
  { product_id: "PROD-06", category_id: "CAT-03", name: "Arabica Coffee 1kg", sku: "SKU-PROD-06", catalog_price: 26.0 },
] as const;

export const SAMPLE_ORDERS = [
  { order_id: "ORD-1001", customer_id: "CUST-01", order_date: "2025-01-14", status: "paid" },
  { order_id: "ORD-1002", customer_id: "CUST-02", order_date: "2025-02-08", status: "paid" },
  { order_id: "ORD-1003", customer_id: "CUST-01", order_date: "2025-03-19", status: "paid" },
  { order_id: "ORD-1004", customer_id: "CUST-03", order_date: "2025-04-11", status: "paid" },
  { order_id: "ORD-1005", customer_id: "CUST-04", order_date: "2025-05-06", status: "paid" },
  { order_id: "ORD-1006", customer_id: "CUST-04", order_date: "2025-06-22", status: "paid" },
  { order_id: "ORD-1007", customer_id: "CUST-01", order_date: "2025-07-15", status: "paid" },
  { order_id: "ORD-1008", customer_id: "CUST-05", order_date: "2025-08-09", status: "paid" },
  { order_id: "ORD-1009", customer_id: "CUST-02", order_date: "2025-09-27", status: "paid" },
  { order_id: "ORD-1010", customer_id: "CUST-03", order_date: "2025-10-18", status: "paid" },
  { order_id: "ORD-1011", customer_id: "CUST-01", order_date: "2025-11-12", status: "paid" },
  { order_id: "ORD-1012", customer_id: "CUST-05", order_date: "2025-12-03", status: "paid" },
] as const;

export const SAMPLE_ORDER_ITEMS = [
  { order_id: "ORD-1001", line_number: 1, product_id: "PROD-01", quantity: 4, unit_price: 45.0 },
  { order_id: "ORD-1001", line_number: 2, product_id: "PROD-02", quantity: 3, unit_price: 14.5 },
  { order_id: "ORD-1002", line_number: 1, product_id: "PROD-03", quantity: 6, unit_price: 12.0 },
  { order_id: "ORD-1003", line_number: 1, product_id: "PROD-04", quantity: 5, unit_price: 18.0 },
  { order_id: "ORD-1004", line_number: 1, product_id: "PROD-02", quantity: 5, unit_price: 14.5 },
  { order_id: "ORD-1004", line_number: 2, product_id: "PROD-05", quantity: 2, unit_price: 22.0 },
  { order_id: "ORD-1005", line_number: 1, product_id: "PROD-06", quantity: 4, unit_price: 26.0 },
  { order_id: "ORD-1006", line_number: 1, product_id: "PROD-01", quantity: 3, unit_price: 45.0 },
  { order_id: "ORD-1007", line_number: 1, product_id: "PROD-01", quantity: 6, unit_price: 48.0 },
  { order_id: "ORD-1007", line_number: 2, product_id: "PROD-03", quantity: 4, unit_price: 12.0 },
  { order_id: "ORD-1008", line_number: 1, product_id: "PROD-05", quantity: 8, unit_price: 22.0 },
  { order_id: "ORD-1009", line_number: 1, product_id: "PROD-06", quantity: 5, unit_price: 26.0 },
  { order_id: "ORD-1009", line_number: 2, product_id: "PROD-02", quantity: 4, unit_price: 14.5 },
  { order_id: "ORD-1010", line_number: 1, product_id: "PROD-01", quantity: 5, unit_price: 48.0 },
  { order_id: "ORD-1011", line_number: 1, product_id: "PROD-06", quantity: 3, unit_price: 26.0 },
  { order_id: "ORD-1011", line_number: 2, product_id: "PROD-04", quantity: 6, unit_price: 18.0 },
  { order_id: "ORD-1012", line_number: 1, product_id: "PROD-01", quantity: 4, unit_price: 48.0 },
  { order_id: "ORD-1012", line_number: 2, product_id: "PROD-02", quantity: 5, unit_price: 14.5 },
] as const;

