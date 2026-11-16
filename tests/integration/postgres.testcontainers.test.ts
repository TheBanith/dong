import { describe, it } from "vitest";

/**
 * Integration tests run against REAL PostgreSQL (plan §2: Testcontainers).
 * Testcontainers needs a working Docker daemon. On the Phase 0 VM the
 * daemon cannot serve containers (no bridge networking, no registry
 * access — see PHASE0-REPORT.md), so this suite is skipped unless
 * DONG_TESTCONTAINERS=1 is set in an environment where Docker works
 * (dev machine / CI with Docker).
 *
 * The equivalent guarantee on this VM is provided by running the same
 * checks against the locally installed PostgreSQL (see PHASE0-REPORT.md:
 * RLS experiment + backup/restore test were executed against it).
 */
const enabled = process.env.DONG_TESTCONTAINERS === "1";

describe.skipIf(!enabled)("postgres via testcontainers", () => {
  it("starts a postgres container and answers SELECT 1", async () => {
    const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
    const { Client } = await import("pg");
    const container = await new PostgreSqlContainer("postgres:16-alpine").start();
    try {
      const client = new Client({ connectionString: container.getConnectionUri() });
      await client.connect();
      const res = await client.query("SELECT 1 AS one");
      await client.end();
      if (res.rows[0]?.one !== 1) throw new Error("unexpected SELECT 1 result");
    } finally {
      await container.stop();
    }
  }, 120_000);
});
