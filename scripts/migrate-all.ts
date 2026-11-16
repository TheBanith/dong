/**
 * Combined migration flow (npm run db:migrate):
 *   1. Drizzle migrations from src/db/migrations (drizzle-orm migrator)
 *   2. Hand-written SQL from db/migrations (ADR-006, migrate-handwritten.ts)
 * Runs on the PRIVILEGED connection (DATABASE_URL, owner role) — ADR-007's
 * separate privileged path for migrations.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

import { runHandwrittenMigrations } from "./migrate-handwritten";

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev";
  const pool = new Pool({ connectionString: url });
  try {
    const db = drizzle(pool);
    const folder = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../src/db/migrations",
    );
    await migrate(db, { migrationsFolder: folder });
    console.log("[migrate] drizzle migrations up to date");
    await runHandwrittenMigrations(pool);
    console.log("[migrate] all migrations applied");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[migrate] FAILED", err);
  process.exit(1);
});
