import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    // Integration tests share ONE real test database (dong_test) and reset it
    // with TRUNCATE between tests, so test FILES must not run in parallel —
    // parallel files deadlock and corrupt each other's fixtures.
    fileParallelism: false,
    // Integration tests that need Docker/Testcontainers opt-in via env flag;
    // they are skipped by default when Docker is unavailable (see tests/integration).
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      // The Financial Gate (plan §9, test-plan §8): the finance module must
      // hold 100% branch coverage. Coverage is collected only with
      // `npm run test:coverage` and is scoped to src/modules/finance.
      include: ["src/modules/finance/**/*.ts"],
      reporter: ["text"],
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100,
      },
    },
  },
});
