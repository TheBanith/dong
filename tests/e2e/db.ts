import { Pool } from "pg";

/**
 * Direct database access for the E2E harness (Phase 10, T10.3).
 *
 * The E2E suite runs against a DEDICATED database (`dong_e2e`) so browser
 * tests never touch the integration suite's fixtures (`dong_test`) or the
 * dev database. This helper is used only for the two things a browser
 * cannot do: reading one-time tokens out of the transactional email
 * outbox (the FakeEmailAdapter writes there; no real mailbox exists) and
 * resetting state between runs. Everything else goes through the real UI.
 */
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_e2e";

export const E2E_APP_DATABASE_URL =
  process.env.E2E_APP_DATABASE_URL ?? "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_e2e";

export const e2ePool = new Pool({ connectionString: E2E_DATABASE_URL });

/** Creates the dong_e2e database when missing (the `dong` role has CREATEDB). */
export async function ensureE2eDatabase(): Promise<void> {
  const admin = new Pool({
    connectionString: "postgres://dong:dong_dev_local@127.0.0.1:5432/postgres",
  });
  try {
    const { rows } = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'dong_e2e'");
    if (rows.length === 0) {
      await admin.query("CREATE DATABASE dong_e2e OWNER dong");
    }
  } finally {
    await admin.end();
  }
}

/** Wipes every domain table (used once per run, before seeding users). */
export async function truncateAll(): Promise<void> {
  await e2ePool.query(
    `TRUNCATE notifications, notification_preferences, settlements,
              expense_items, expense_item_assignments, expense_adjustments,
              expenses, expense_payers, expense_splits, expense_versions,
              groups, group_members, invitations, categories, audit_events,
              users, sessions, auth_tokens, email_outbox, idempotency_keys
     RESTART IDENTITY CASCADE`,
  );
}

/** Extracts the one-time token from the newest outbox email to `email`. */
export async function latestOutboxToken(email: string): Promise<string> {
  const { rows } = await e2ePool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = lower($1) ORDER BY created_at DESC LIMIT 1",
    [email],
  );
  if (rows.length === 0) throw new Error(`no outbox email for ${email}`);
  const match = /[?&]token=([A-Za-z0-9_-]+)/.exec(rows[0].text_body);
  if (!match) throw new Error(`no token link in outbox email for ${email}`);
  return match[1];
}

/**
 * Extracts the path+query of the first link containing `marker` from the
 * newest outbox email to `email` — e.g. the registration completion link,
 * which in the seamless invite flow also carries the `invite` parameter.
 * The path form keeps the link usable against the E2E base URL regardless
 * of the APP_BASE_URL the email was rendered with.
 */
export async function latestOutboxLinkPath(email: string, marker: string): Promise<string> {
  const { rows } = await e2ePool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = lower($1) ORDER BY created_at DESC LIMIT 1",
    [email],
  );
  if (rows.length === 0) throw new Error(`no outbox email for ${email}`);
  const match = new RegExp(`https?://\\S*${marker.replace(/\//g, "\\/")}\\S*`).exec(
    rows[0].text_body,
  );
  if (!match) throw new Error(`no ${marker} link in outbox email for ${email}`);
  const url = new URL(match[0]);
  return url.pathname + url.search;
}
