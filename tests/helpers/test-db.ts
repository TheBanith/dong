import path from "node:path";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

import { runHandwrittenMigrations } from "../../scripts/migrate-handwritten";

/**
 * Integration-test database helpers. Tests run against the REAL local
 * Postgres (test-plan: integration on real PostgreSQL, no mocks) using the
 * dedicated `dong_test` database. URLs default to the local dev setup
 * (scripts/setup-db.sql) and can be overridden via the environment.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_test";

export const APP_TEST_DATABASE_URL =
  process.env.APP_TEST_DATABASE_URL ??
  "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_test";

export const testPool = new Pool({ connectionString: TEST_DATABASE_URL });

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Applies drizzle + hand-written migrations to dong_test (idempotent).
 *  Serialized across parallel test workers with a session advisory lock —
 *  two files migrating at once otherwise race on CREATE SCHEMA drizzle. */
export async function ensureTestMigrations(): Promise<void> {
  const lockClient = await testPool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock(727271)");
    const db = drizzle(testPool);
    await migrate(db, { migrationsFolder: path.join(repoRoot, "src/db/migrations") });
    await runHandwrittenMigrations(testPool, () => undefined);
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock(727271)").catch(() => undefined);
    lockClient.release();
  }
}

export async function truncateAuthTables(): Promise<void> {
  await testPool.query(
    "TRUNCATE users, sessions, auth_tokens, email_outbox, idempotency_keys RESTART IDENTITY CASCADE",
  );
}

export async function truncateGroupTables(): Promise<void> {
  await testPool.query(
    "TRUNCATE groups, group_members, invitations, categories, audit_events RESTART IDENTITY CASCADE",
  );
}

export async function truncateExpenseTables(): Promise<void> {
  await testPool.query(
    "TRUNCATE expenses, expense_payers, expense_splits, expense_versions RESTART IDENTITY CASCADE",
  );
}

export async function truncateSettlementTables(): Promise<void> {
  await testPool.query("TRUNCATE settlements RESTART IDENTITY CASCADE");
}

export async function truncateNotificationTables(): Promise<void> {
  await testPool.query(
    "TRUNCATE notifications, notification_preferences RESTART IDENTITY CASCADE",
  );
}

/** Extracts the one-time token from an outbox email body (the link query param). */
export function tokenFromOutboxBody(body: string): string {
  const match = /[?&]token=([A-Za-z0-9_-]+)/.exec(body);
  if (!match) throw new Error("no token link found in outbox body");
  return match[1];
}
