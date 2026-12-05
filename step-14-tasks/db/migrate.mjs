import { Pool } from "@neondatabase/serverless";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function loadEnvMap() {
  const map = new Map();
  if (process.env.DATABASE_URL) map.set("DATABASE_URL", process.env.DATABASE_URL);
  if (process.env.ENTERPRISE_DATABASE_URL) {
    map.set("ENTERPRISE_DATABASE_URL", process.env.ENTERPRISE_DATABASE_URL);
  }
  const devVarsPath = path.join(projectRoot, ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    const content = fs.readFileSync(devVarsPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.+)$/);
      if (match && !map.has(match[1])) {
        map.set(match[1], match[2].trim().replace(/^["']|["']$/g, ""));
      }
    }
  }
  return map;
}

async function migrateDatabase(label, connectionString) {
  console.log(`\n=== Migrating ${label} ===`);
  const pool = new Pool({ connectionString });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await pool.query("SELECT filename FROM schema_migrations");
    const applied = new Set(appliedRes.rows.map((r) => r.filename));

    const migrationsDir = path.join(__dirname, "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`skip  ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (filename) VALUES ($1)",
          [file],
        );
        await client.query("COMMIT");
        console.log(`apply ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  const envMap = loadEnvMap();
  const sharedUrl = envMap.get("DATABASE_URL");
  if (!sharedUrl) {
    throw new Error("DATABASE_URL is not set in environment or .dev.vars");
  }
  await migrateDatabase("shared (HYPERDRIVE)", sharedUrl);

  const enterpriseUrl = envMap.get("ENTERPRISE_DATABASE_URL");
  if (enterpriseUrl) {
    await migrateDatabase("enterprise (HYPERDRIVE_ENTERPRISE)", enterpriseUrl);
  }
  console.log("\nAll tenant databases are up to date.");
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
