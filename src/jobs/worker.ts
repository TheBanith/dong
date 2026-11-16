/**
 * Background worker entry point (same codebase as the app — plan §1).
 *
 * Phase 1 (ADR-002): pg-boss drives the email outbox. A dispatch job is
 * enqueued every few seconds (singleton, so dispatches never overlap) and
 * each run processes one batch of due outbox rows via the Email adapter
 * (Mailjet when keys are configured, otherwise the Fake adapter).
 * A daily maintenance job cleans up expired idempotency keys (ADR-008).
 *
 * The worker uses the PRIVILEGED database connection (DATABASE_URL):
 * cross-user jobs are ADR-007's explicit privileged path, and email_outbox
 * has no grants/policies for the runtime role at all.
 */
import { PgBoss } from "pg-boss";

import { getEmailAdapter } from "@/adapters/email";
import { pool } from "@/db";
import { cleanupExpiredIdempotencyKeys, processOutboxBatch } from "@/jobs/email-outbox";
import { logger } from "@/lib/logger";

const OUTBOX_QUEUE = "email.outbox.dispatch";
const CLEANUP_QUEUE = "maintenance.idempotency-cleanup";
const DISPATCH_INTERVAL_MS = 5_000;

async function main(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev";
  const boss = new PgBoss(connectionString);
  boss.on("error", (err) => logger.error("pg-boss error", { error: String(err) }));

  await boss.start();
  await boss.createQueue(OUTBOX_QUEUE);
  await boss.createQueue(CLEANUP_QUEUE);

  await boss.work(OUTBOX_QUEUE, async () => {
    const result = await processOutboxBatch({ adapter: getEmailAdapter() });
    if (result.claimed > 0) {
      logger.info("email outbox batch processed", { ...result });
    }
  });

  await boss.work(CLEANUP_QUEUE, async () => {
    const deleted = await cleanupExpiredIdempotencyKeys(pool);
    if (deleted > 0) logger.info("expired idempotency keys cleaned", { deleted });
  });

  // Daily cleanup at 03:17 (server time); dispatch runs on an interval with a
  // singleton key so a slow batch never overlaps the next one.
  await boss.schedule(CLEANUP_QUEUE, "17 3 * * *");
  const dispatch = () =>
    boss
      .send(OUTBOX_QUEUE, {}, { singletonKey: OUTBOX_QUEUE })
      .catch((err) => logger.error("outbox dispatch enqueue failed", { error: String(err) }));
  await dispatch();
  const timer = setInterval(dispatch, DISPATCH_INTERVAL_MS);

  logger.info("worker started", { service: "worker", phase: 1 });

  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });

  clearInterval(timer);
  await boss.stop();
  await pool.end();
  logger.info("worker stopped", { service: "worker" });
}

void main();
