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
      if (match) return match[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  throw new Error("DATABASE_URL is not set.");
}

async function main() {
  const pool = new Pool({ connectionString: loadDatabaseUrl() });
  try {
    const res = await pool.query(
      "SELECT COUNT(*)::int AS total FROM policy_passages",
    );
    console.log(
      `policy_passages rows currently in Neon: ${res.rows[0]?.total ?? 0}`,
    );
    console.log(
      "Note: Live @cf/baai/bge-m3 embeddings are generated automatically on first search_sales_policy/find_products call inside the Worker via env.AI.",
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

