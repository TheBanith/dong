/**
 * Copies the assets the Next standalone server needs next to server.js —
 * the same steps docker/Dockerfile performs for the runner stage — so the
 * production build can be run locally with `node .next/standalone/server.js`
 * (E2E, load tests, walkthroughs). Run after `npm run build`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standalone = path.join(root, ".next", "standalone");

if (!fs.existsSync(path.join(standalone, "server.js"))) {
  console.error(
    "[prepare-standalone] .next/standalone/server.js missing — run `npm run build` first",
  );
  process.exit(1);
}

fs.cpSync(path.join(root, "public"), path.join(standalone, "public"), { recursive: true });
fs.mkdirSync(path.join(standalone, ".next"), { recursive: true });
fs.cpSync(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"), {
  recursive: true,
});
console.log("[prepare-standalone] public/ and .next/static copied into .next/standalone");
