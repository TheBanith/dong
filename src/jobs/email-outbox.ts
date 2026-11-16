import { randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import type { EmailAdapter, EmailMessage } from "@/adapters/email";
import { systemClock, type Clock } from "@/adapters/clock";
import { pool } from "@/db";
import { logger } from "@/lib/logger";

/**
 * Transactional email outbox (ADR-002).
 *
 * `enqueueEmail` writes the row inside the caller's transaction, so an email
 * exists if and only if the domain change committed. `processOutboxBatch`
 * (driven by the pg-boss worker, and callable directly in tests) claims due
 * rows with FOR UPDATE SKIP LOCKED, sends them through the Email adapter and
 * applies the retry policy: exponential backoff, max 5 attempts, then DEAD.
 */
export const OUTBOX_MAX_ATTEMPTS = 5;
export const OUTBOX_BASE_BACKOFF_MS = 30_000;
export const OUTBOX_MAX_BACKOFF_MS = 60 * 60 * 1000;

/** Pure backoff schedule — unit-tested. `attempts` = failures so far (>=1). */
export function outboxBackoffMs(attempts: number): number {
  return Math.min(OUTBOX_BASE_BACKOFF_MS * 2 ** (attempts - 1), OUTBOX_MAX_BACKOFF_MS);
}

export async function enqueueEmail(
  client: PoolClient,
  message: EmailMessage,
): Promise<{ id: string }> {
  // The id is generated here instead of via RETURNING: since Phase 2 the
  // enqueue also runs inside RLS-scoped domain transactions (dong_app),
  // and that role deliberately has INSERT-only access to the outbox —
  // RETURNING would require SELECT privilege/policy on the table.
  const id = randomUUID();
  await client.query(
    `INSERT INTO email_outbox (id, to_email, subject, text_body, html_body)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, message.to, message.subject, message.text, message.html ?? null],
  );
  return { id };
}

interface OutboxRow {
  id: string;
  to_email: string;
  subject: string;
  text_body: string;
  html_body: string | null;
  attempts: number;
}

export interface OutboxBatchResult {
  claimed: number;
  sent: number;
  failed: number;
  dead: number;
}

export async function processOutboxBatch(opts: {
  adapter: EmailAdapter;
  db?: Pool;
  clock?: Clock;
  batchSize?: number;
}): Promise<OutboxBatchResult> {
  const db = opts.db ?? pool;
  const clock = opts.clock ?? systemClock;
  const batchSize = opts.batchSize ?? 20;
  const now = clock.now();

  const { rows } = await db.query<OutboxRow>(
    `UPDATE email_outbox SET status = 'SENDING'
      WHERE id IN (
        SELECT id FROM email_outbox
         WHERE status = 'PENDING' AND next_attempt_at <= $1
         ORDER BY created_at
         LIMIT $2
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, to_email, subject, text_body, html_body, attempts`,
    [now, batchSize],
  );

  const result: OutboxBatchResult = { claimed: rows.length, sent: 0, failed: 0, dead: 0 };

  for (const row of rows) {
    try {
      await opts.adapter.send({
        to: row.to_email,
        subject: row.subject,
        text: row.text_body,
        ...(row.html_body ? { html: row.html_body } : {}),
      });
      await db.query("UPDATE email_outbox SET status = 'SENT', sent_at = $2 WHERE id = $1", [
        row.id,
        clock.now(),
      ]);
      result.sent += 1;
    } catch (err) {
      const attempts = row.attempts + 1;
      // Error text may contain provider details; store a bounded excerpt and
      // never the message body (constitution P10 hygiene).
      const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      if (attempts >= OUTBOX_MAX_ATTEMPTS) {
        await db.query(
          "UPDATE email_outbox SET status = 'DEAD', attempts = $2, last_error = $3 WHERE id = $1",
          [row.id, attempts, lastError],
        );
        result.dead += 1;
        logger.error("email outbox message DEAD", { outbox_id: row.id, attempts });
      } else {
        const nextAttemptAt = new Date(clock.now().getTime() + outboxBackoffMs(attempts));
        await db.query(
          `UPDATE email_outbox
              SET status = 'PENDING', attempts = $2, last_error = $3, next_attempt_at = $4
            WHERE id = $1`,
          [row.id, attempts, lastError, nextAttemptAt],
        );
        result.failed += 1;
        logger.warn("email outbox send failed; retry scheduled", {
          outbox_id: row.id,
          attempts,
        });
      }
    }
  }
  return result;
}

/** ADR-008 hygiene: idempotency keys are cleaned up 24h after creation. */
export async function cleanupExpiredIdempotencyKeys(db: Pool = pool): Promise<number> {
  const { rowCount } = await db.query("DELETE FROM idempotency_keys WHERE expires_at <= now()");
  return rowCount ?? 0;
}
