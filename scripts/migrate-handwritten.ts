/**
 * Hand-written SQL migration runner (ADR-006).
 *
 * Applies db/migrations/*.sql in filename order, each in its own transaction,
 * and records applied files in public.handwritten_migrations. Files are
 * forward-only and must be idempotent-friendly (IF NOT EXISTS etc.) because
 * the same file is applied to dev, test and production databases.
 *
 * Run directly:  npx tsx scripts/migrate-handwritten.ts
 * Or via the combined flow: npm run db:migrate (scripts/migrate-all.ts).
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Pool } from "pg";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../db/migrations",
);

export async function runHandwrittenMigrations(
  pool: Pool,
  log: (msg: string) => void = console.log,
): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.handwritten_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();

  const applied: string[] = [];
  for (const file of files) {
    const { rows } = await pool.query<{ name: string }>(
      "SELECT name FROM public.handwritten_migrations WHERE name = $1",
      [file],
    );
    if (rows.length > 0) continue;

    const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO public.handwritten_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      applied.push(file);
      log(`[migrate] applied ${file}`);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
  return applied;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const url = process.env.DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev";
  const pool = new Pool({ connectionString: url });
  runHandwrittenMigrations(pool)
    .then(async (applied) => {
      console.log(
        applied.length > 0
          ? `[migrate] done (${applied.length} applied)`
          : "[migrate] nothing to apply",
      );
      await pool.end();
    })
    .catch(async (err) => {
      console.error("[migrate] FAILED", err);
      await pool.end().catch(() => undefined);
      process.exit(1);
    });
}
