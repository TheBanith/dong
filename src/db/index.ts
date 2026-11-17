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

/**
 * Pool size (Phase 10 load test, T10.2): pg's default is 10. The knob
 * exists so a deployment can match its database/instance size; the
 * default is unchanged. Measured on the dev VM, raising it does not fix
 * CPU-bound queueing — see PHASE10-REPORT.md before tuning.
 */
const poolMax = Number(process.env.PG_POOL_MAX ?? "10");

export const pool = new Pool({ connectionString, max: poolMax });

export const db = drizzle(pool, { schema });

/**
 * Runtime pool (ADR-007): connects as the non-owner `dong_app` role
 * (NOBYPASSRLS) so Row Level Security actually applies to domain queries.
 * Falls back to the privileged connection when APP_DATABASE_URL is unset
 * (e.g. hosts where the role has not been created yet).
 * The privileged `pool` above is reserved for migrations, the worker and
 * auth-boundary lookups — see src/db/transactions.ts.
 */
const appConnectionString = process.env.APP_DATABASE_URL ?? connectionString;

export const appPool = new Pool({ connectionString: appConnectionString, max: poolMax });

export const appDb = drizzle(appPool, { schema });

/** Simple connectivity ping used by /api/health. Returns true when Postgres answers. */
export async function pingDb(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
