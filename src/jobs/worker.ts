/**
 * Background worker entry point (same codebase as the app — plan §1).
 * Jobs (email outbox, receipt scans, cleanups) will be wired to pg-boss in
 * later phases (Phase 1 email, Phase 8 receipts). Phase 0 only proves the
 * process starts and stays alive as its own service.
 */
import { logger } from "@/lib/logger";

async function main(): Promise<void> {
  logger.info("worker started", { service: "worker", phase: 0 });
  // Keep the process alive until signalled.
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
  logger.info("worker stopped", { service: "worker" });
}

void main();
