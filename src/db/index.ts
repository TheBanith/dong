import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import * as schema from "./schema";

/**
 * Single pg Pool for the app (plan ADR-009 — no per-request Workers-style
 * connection limits apply here). DATABASE_URL comes from the environment;
 * the fallback is the local Phase 0 dev database only.
 */
const connectionString =
  process.env.DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev";

export const pool = new Pool({ connectionString });

export const db = drizzle(pool, { schema });

/** Simple connectivity ping used by /api/health. Returns true when Postgres answers. */
export async function pingDb(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
