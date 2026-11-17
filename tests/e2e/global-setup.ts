import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import type { FullConfig } from "@playwright/test";

import { E2E_DATABASE_URL, ensureE2eDatabase, truncateAll } from "./db";

const execFileAsync = promisify(execFile);

/**
 * E2E global setup (T10.3):
 *  1. Creates the dedicated `dong_e2e` database and applies ALL migrations
 *     via the project's migration CLI (scripts/migrate-all.ts).
 *  2. Registers the two shared users (A = owner, B = member) through the
 *     REAL HTTP API — POST /auth/register (immediate registration,
 *     DEC-2026-11-18-A) returns a session cookie directly — and stores
 *     the cookies as Playwright storageState files for the specs.
 *
 * Registering via the API (not SQL) keeps the seeded users honest: they
 * pass through Argon2id hashing and the session service exactly like
 * UI-registered users. The register/login UI flow itself is exercised
 * separately by scenario 1 in dong.spec.ts (user C).
 *
 * Rate limits (AUTH-5) shape this design: register allows 3/hour per IP
 * and login 5/min per IP against one server process, so the whole
 * suite reuses these two sessions instead of logging in per test.
 */
// Playwright loads this file as CJS (no import.meta): resolve from the
// repo root, which is the working directory of every Playwright run.
export const AUTH_DIR = path.join(process.cwd(), "tests", "e2e", ".auth");
export const USER_A = {
  email: "a@e2e.test",
  displayName: "کاربر الف",
  password: "e2e-password-a1",
};
export const USER_B = { email: "b@e2e.test", displayName: "کاربر ب", password: "e2e-password-b1" };

async function registerAndLogin(
  baseURL: string,
  user: { email: string; displayName: string; password: string },
): Promise<string> {
  // Immediate registration (DEC-2026-11-18-A): one call creates the
  // account AND returns the session cookie — no email round-trip, no
  // separate login needed for seeding.
  const register = await fetch(`${baseURL}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: user.email,
      display_name: user.displayName,
      password: user.password,
    }),
  });
  if (!register.ok) throw new Error(`register for ${user.email}: HTTP ${register.status}`);
  const setCookie = register.headers.get("set-cookie") ?? "";
  const match = /dong_session=([^;]+)/.exec(setCookie);
  if (!match) throw new Error(`register for ${user.email}: no session cookie`);
  return match[1];
}

function storageState(baseURL: string, cookieValue: string): string {
  const url = new URL(baseURL);
  return JSON.stringify(
    {
      cookies: [
        {
          name: "dong_session",
          value: cookieValue,
          domain: url.hostname,
          path: "/",
          expires: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    },
    null,
    2,
  );
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0].use.baseURL as string;

  await ensureE2eDatabase();

  // Apply ALL migrations to dong_e2e via the project's own migration CLI
  // (scripts/migrate-all.ts honors DATABASE_URL). It is spawned with tsx
  // rather than imported: the migration modules use ESM-only import.meta,
  // which Playwright's CJS loader cannot parse.
  await execFileAsync("npx", ["tsx", "scripts/migrate-all.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
  });

  await truncateAll();

  fs.mkdirSync(AUTH_DIR, { recursive: true });
  for (const [file, user] of [
    ["userA.json", USER_A],
    ["userB.json", USER_B],
  ] as const) {
    const cookie = await registerAndLogin(baseURL, user);
    fs.writeFileSync(path.join(AUTH_DIR, file), storageState(baseURL, cookie));
  }
}
