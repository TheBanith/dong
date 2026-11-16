import { defineConfig } from "drizzle-kit";

/**
 * Drizzle Kit config (plan ADR-009: plain pg pool on the container).
 * Generated migrations land in src/db/migrations; advanced constraints
 * (triggers, constraint triggers — ADR-006) are hand-written SQL and live
 * in db/migrations/ at the repo root, applied separately.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./src/db/migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev",
  },
  strict: true,
  verbose: true,
});
