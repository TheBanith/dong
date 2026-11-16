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
    // Integration tests that need Docker/Testcontainers opt-in via env flag;
    // they are skipped by default when Docker is unavailable (see tests/integration).
    testTimeout: 30_000,
  },
});
