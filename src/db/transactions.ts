import type { PoolClient } from "pg";

import { appPool, pool } from "./index";

/**
 * Transaction helpers implementing the ADR-007 (RLS) execution rules:
 *
 * - Domain work for a known user runs through `withUserTransaction`, which
 *   uses the NOBYPASSRLS runtime role (`appPool`) and sets
 *   `set_config('app.user_id', …, true)` as the FIRST statement of the
 *   transaction. The setting is transaction-local, so it cannot leak across
 *   pooled connections (ADR-009).
 * - Migrations, the worker and auth-boundary lookups (login by email,
 *   session-by-token, token consume — all happen before a user context
 *   exists) use the privileged owner connection via
 *   `withPrivilegedTransaction` / the plain `pool`.
 */

export async function withUserTransaction<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function withPrivilegedTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
