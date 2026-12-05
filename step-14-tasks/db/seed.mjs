import { Pool } from "@neondatabase/serverless";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const devVarsPath = path.join(projectRoot, ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    const content = fs.readFileSync(devVarsPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^DATABASE_URL\s*=\s*(.+)$/);
      if (match) {
        return match[1].trim().replace(/^["']|["']$/g, "");
      }
    }
  }
  throw new Error("DATABASE_URL is not set in environment or .dev.vars");
}

async function main() {
  const targetOrgId = process.argv[2];
  if (!targetOrgId) {
    console.error("Usage: node db/seed.mjs <org_id>");
    process.exit(1);
  }

  const pool = new Pool({ connectionString: loadDatabaseUrl() });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO customers (org_id, customer_id, name, email, city)
       SELECT $1, customer_id, name, email, city FROM customers WHERE org_id = 'org_demo'
       ON CONFLICT (org_id, customer_id) DO NOTHING`,
      [targetOrgId],
    );
    await client.query(
      `INSERT INTO categories (org_id, category_id, name)
       SELECT $1, category_id, name FROM categories WHERE org_id = 'org_demo'
       ON CONFLICT (org_id, category_id) DO NOTHING`,
      [targetOrgId],
    );
    await client.query(
      `INSERT INTO products (org_id, product_id, category_id, name, sku, catalog_price, active)
       SELECT $1, product_id, category_id, name, sku, catalog_price, active FROM products WHERE org_id = 'org_demo'
       ON CONFLICT (org_id, product_id) DO NOTHING`,
      [targetOrgId],
    );
    await client.query(
      `INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
       SELECT $1, order_id, customer_id, order_date, status FROM orders WHERE org_id = 'org_demo'
       ON CONFLICT (org_id, order_id) DO NOTHING`,
      [targetOrgId],
    );
    await client.query(
      `INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
       SELECT $1, order_id, line_number, product_id, quantity, unit_price FROM order_items WHERE org_id = 'org_demo'
       ON CONFLICT (org_id, order_id, line_number) DO NOTHING`,
      [targetOrgId],
    );
    await client.query("COMMIT");
    console.log(`Seeded 3NF sales data for org_id=${targetOrgId} from org_demo.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});

