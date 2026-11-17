import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import type { FullConfig } from "@playwright/test";

import { E2E_DATABASE_URL, ensureE2eDatabase, latestOutboxToken, truncateAll } from "./db";

const execFileAsync = promisify(execFile);

/**
 * E2E global setup (T10.3):
 *  1. Creates the dedicated `dong_e2e` database and applies ALL migrations
 *     via the project's migration CLI (scripts/migrate-all.ts).
 *  2. Registers the two shared users (A = owner, B = member) through the
 *     REAL HTTP API — register/request, token read from the email outbox,
 *     register/complete, login — and stores their session cookies as
 *     Playwright storageState files for the specs.
 *
 * Registering via the API (not SQL) keeps the seeded users honest: they
 * pass through Argon2id hashing, token hashing and the session service
 * exactly like UI-registered users. The register→login UI flow itself is
 * exercised separately by scenario 1 in dong.spec.ts (user C).
 *
 * Rate limits (AUTH-5) shape this design: register/request allows 3/hour
 * per IP and login 5/min per IP against one server process, so the whole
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
  const request = await fetch(`${baseURL}/api/v1/auth/register/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email }),
  });
  if (!request.ok) throw new Error(`register/request for ${user.email}: HTTP ${request.status}`);

  const token = await latestOutboxToken(user.email);
  const complete = await fetch(`${baseURL}/api/v1/auth/register/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, display_name: user.displayName, password: user.password }),
  });
  if (!complete.ok) throw new Error(`register/complete for ${user.email}: HTTP ${complete.status}`);

  const login = await fetch(`${baseURL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  if (!login.ok) throw new Error(`login for ${user.email}: HTTP ${login.status}`);
  const setCookie = login.headers.get("set-cookie") ?? "";
  const match = /dong_session=([^;]+)/.exec(setCookie);
  if (!match) throw new Error(`login for ${user.email}: no session cookie`);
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
