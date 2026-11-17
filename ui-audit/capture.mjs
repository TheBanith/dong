/**
 * UI audit screenshot capture (research only — no app code changes).
 *
 * Boots the production standalone build against the dedicated dong_e2e
 * database (same flow as tests/e2e), seeds a realistic group through the
 * real HTTP API, then screenshots the key screens with Playwright:
 * Pixel 7 (mobile) + Desktop Chrome, light + dark color schemes.
 *
 * Run from the repo root:  node ui-audit/capture.mjs
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { chromium, devices } from "@playwright/test";
import { Pool } from "pg";

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const OUT = path.join(ROOT, "ui-audit");
const PORT = 3100;
const BASE = `http://localhost:${PORT}`;
const DB_URL = "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_e2e";
const APP_DB_URL = "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_e2e";

const pool = new Pool({ connectionString: DB_URL });
const log = (...a) => console.log("[capture]", ...a);

async function ensureDb() {
  const admin = new Pool({
    connectionString: "postgres://dong:dong_dev_local@127.0.0.1:5432/postgres",
  });
  try {
    const { rows } = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'dong_e2e'");
    if (rows.length === 0) await admin.query("CREATE DATABASE dong_e2e OWNER dong");
  } finally {
    await admin.end();
  }
  await execFileAsync("npx", ["tsx", "scripts/migrate-all.ts"], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: DB_URL },
  });
  await pool.query(
    `TRUNCATE notifications, notification_preferences, settlements,
            expense_items, expense_item_assignments, expense_adjustments,
            expenses, expense_payers, expense_splits, expense_versions,
            groups, group_members, invitations, categories, audit_events,
            users, sessions, auth_tokens, email_outbox, idempotency_keys
     RESTART IDENTITY CASCADE`,
  );
}

function startServer() {
  const child = spawn("node", [".next/standalone/server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: DB_URL,
      APP_DATABASE_URL: APP_DB_URL,
      APP_BASE_URL: BASE,
      AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else",
    },
    stdio: "pipe",
  });
  child.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  return child;
}

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("server did not become healthy");
}

async function latestOutboxToken(email) {
  const { rows } = await pool.query(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = lower($1) ORDER BY created_at DESC LIMIT 1",
    [email],
  );
  const m = /[?&]token=([A-Za-z0-9_-]+)/.exec(rows[0]?.text_body ?? "");
  if (!m) throw new Error(`no token in outbox for ${email}`);
  return m[1];
}

async function registerUser({ email, displayName, password }) {
  let r = await fetch(`${BASE}/api/v1/auth/register/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!r.ok) throw new Error(`register/request ${email}: ${r.status}`);
  const token = await latestOutboxToken(email);
  r = await fetch(`${BASE}/api/v1/auth/register/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, display_name: displayName, password }),
  });
  if (!r.ok) throw new Error(`register/complete ${email}: ${r.status} ${await r.text()}`);
  r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error(`login ${email}: ${r.status}`);
  const cookie = /dong_session=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")[1];
  return cookie;
}

function api(cookie) {
  return async (method, url, body, extraHeaders = {}) => {
    const r = await fetch(`${BASE}${url}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Cookie: `dong_session=${cookie}`,
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${text.slice(0, 300)}`);
    return data;
  };
}

const uuid = () => crypto.randomUUID();

async function seed() {
  const cookieA = await registerUser({
    email: "a@e2e.test",
    displayName: "هادی احمدی",
    password: "e2e-password-a1",
  });
  const cookieB = await registerUser({
    email: "b@e2e.test",
    displayName: "سارا محمدی",
    password: "e2e-password-b1",
  });
  const A = api(cookieA);
  const B = api(cookieB);

  const group = await A("POST", "/api/v1/groups", { name: "سفر مشهد" });
  const gid = group.id ?? group.group?.id;
  if (!gid) throw new Error(`unexpected group response: ${JSON.stringify(group).slice(0, 200)}`);
  log("group", gid);

  const members0 = await A("GET", `/api/v1/groups/${gid}/members`);
  const memberList = members0.members ?? members0;
  const ownerMember = memberList.find((m) => m.role === "OWNER");

  const guests = {};
  for (const name of ["سارا محمدی", "رضا کریمی", "مریم حسینی"]) {
    const g = await A("POST", `/api/v1/groups/${gid}/members`, { display_name: name });
    guests[name] = g.id ?? g.member?.id;
  }
  // B claims the «سارا محمدی» guest row via an emailed invitation.
  await A("POST", `/api/v1/groups/${gid}/members/${guests["سارا محمدی"]}/invite`, {
    email: "b@e2e.test",
  });
  const inviteToken = await latestOutboxToken("b@e2e.test");
  await B("POST", "/api/v1/invitations/accept", { token: inviteToken });

  const members = (await A("GET", `/api/v1/groups/${gid}/members`)).members;
  const byName = Object.fromEntries(members.map((m) => [m.display_name, m.id]));
  const cats = (await A("GET", `/api/v1/groups/${gid}/categories`)).categories ?? [];
  const catByName = Object.fromEntries(cats.map((c) => [c.name, c.id]));
  const ALL = members.map((m) => m.id);
  const H = byName["هادی احمدی"];
  const S = byName["سارا محمدی"];
  const R = byName["رضا کریمی"];
  const M = byName["مریم حسینی"];
  log("members", byName, "categories", Object.keys(catByName));

  const create = (body) =>
    A("POST", `/api/v1/groups/${gid}/expenses`, body, { "Idempotency-Key": uuid() });

  // 1) Simple EQUAL dinner.
  const e1 = await create({
    description: "شام رستوران سنتی",
    total_amount: "900000",
    expense_date: "2026-11-14",
    category_id: catByName["غذا"] ?? null,
    note: null,
    split_method: "EQUAL",
    payers: [{ member_id: H, amount: "900000" }],
    participants: ALL.map((id) => ({ member_id: id })),
  });

  // 2) Multi-payer SHARES train tickets.
  await create({
    description: "بلیط قطار رفت",
    total_amount: "2400000",
    expense_date: "2026-11-15",
    category_id: catByName["حمل‌ونقل"] ?? null,
    note: "قطار ۵ ستاره، کوپهٔ ۴ نفره",
    split_method: "SHARES",
    payers: [
      { member_id: H, amount: "1400000" },
      { member_id: R, amount: "1000000" },
    ],
    participants: [
      { member_id: H, weight: "2" },
      { member_id: S, weight: "1" },
      { member_id: R, weight: "1" },
      { member_id: M, weight: "1" },
    ],
  });

  // 3) EXACT souvenirs, paid by Sara.
  await B("POST", `/api/v1/groups/${gid}/expenses`, {
    description: "خرید سوغاتی",
    total_amount: "450000",
    expense_date: "2026-11-16",
    category_id: catByName["خرید"] ?? null,
    note: null,
    split_method: "EXACT",
    payers: [{ member_id: S, amount: "450000" }],
    participants: [
      { member_id: H, amount: "200000" },
      { member_id: S, amount: "250000" },
    ],
  }, { "Idempotency-Key": uuid() });

  // 4) ITEMIZED pizza night (financial-rules §4.3 shape).
  const itemizedBody = (payerAmount) => ({
    description: "پیتزا و مخلفات",
    expense_date: "2026-11-16",
    category_id: catByName["غذا"] ?? null,
    note: null,
    split_method: "ITEMIZED",
    payers: [{ member_id: H, amount: payerAmount }],
    items: [
      {
        name: "پیتزا مخصوص",
        line_total: "250000",
        quantity: 1,
        assignments: [
          { member_id: H, weight: "1" },
          { member_id: S, weight: "1" },
        ],
      },
      {
        name: "سالاد سزار",
        line_total: "145000",
        quantity: 1,
        assignments: [
          { member_id: S, weight: "1" },
          { member_id: R, weight: "1" },
        ],
      },
      {
        name: "نوشابه و دوغ",
        line_total: "145000",
        quantity: 1,
        assignments: [
          { member_id: H, weight: "1" },
          { member_id: R, weight: "1" },
        ],
      },
    ],
    adjustments: [
      { type: "DISCOUNT", mode: "PERCENT", value_permille: 100, split_type: "PROPORTIONAL" },
      { type: "SERVICE", mode: "PERCENT", value_permille: 50, split_type: "PROPORTIONAL" },
      { type: "TAX", mode: "PERCENT", value_permille: 90, split_type: "PROPORTIONAL" },
      { type: "TIP", mode: "FIXED", value: "20000", split_type: "EQUAL" },
    ],
  });
  const preview = await A("POST", `/api/v1/groups/${gid}/expenses/preview`, itemizedBody("1"));
  const e4 = await create(itemizedBody(String(preview.total_amount)));
  log("itemized total", preview.total_amount);

  // 5) Settlement: Maryam pays Hadi part of her debt.
  await A("POST", `/api/v1/groups/${gid}/settlements`, {
    payer_member_id: M,
    receiver_member_id: H,
    amount: "200000",
    settled_on: "2026-11-17",
    note: "بابت شام و بلیط",
  }, { "Idempotency-Key": uuid() });

  // 6) Sara records the taxi — this notifies Hadi (EXPENSE_CREATED).
  await B("POST", `/api/v1/groups/${gid}/expenses`, {
    description: "تاکسی برگشت به هتل",
    total_amount: "120000",
    expense_date: "2026-11-17",
    category_id: catByName["حمل‌ونقل"] ?? null,
    note: null,
    split_method: "EQUAL",
    payers: [{ member_id: S, amount: "120000" }],
    participants: ALL.map((id) => ({ member_id: id })),
  }, { "Idempotency-Key": uuid() });

  return { cookieA, gid, e1Id: e1.id, e4Id: e4.id, ownerMemberId: ownerMember?.id };
}

async function shoot(page, name, { full = false } = {}) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(OUT, name), fullPage: full });
  log("shot", name);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await ensureDb();
  const server = startServer();
  try {
    await waitHealth();
    const { cookieA, gid, e1Id, e4Id } = await seed();
    const groupUrl = `/app/groups/${gid}`;

    const browser = await chromium.launch();
    const storageState = {
      cookies: [
        {
          name: "dong_session",
          value: cookieA,
          domain: "localhost",
          path: "/",
          expires: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    };

    const metrics = {};

    // ---------- logged-out pages (mobile) ----------
    const anon = await browser.newContext({ ...devices["Pixel 7"], locale: "fa-IR" });
    const ap = await anon.newPage();
    await ap.goto(`${BASE}/`);
    await shoot(ap, "m-01-landing.png");
    await ap.goto(`${BASE}/login`);
    await shoot(ap, "m-02-login.png");
    await ap.goto(`${BASE}/register`);
    await shoot(ap, "m-03-register.png");
    await anon.close();

    // ---------- mobile, light ----------
    const mob = await browser.newContext({
      ...devices["Pixel 7"],
      locale: "fa-IR",
      storageState,
    });
    const mp = await mob.newPage();
    await mp.goto(`${BASE}/app`);
    await shoot(mp, "m-04-app-home.png");
    await mp.goto(`${BASE}${groupUrl}`);
    await shoot(mp, "m-05-group-top.png");
    metrics.groupPage = await mp.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      screens: +(document.documentElement.scrollHeight / window.innerHeight).toFixed(1),
      interactiveCount: document.querySelectorAll("a,button,input,select,textarea").length,
    }));
    await shoot(mp, "m-06-group-full.png", { full: true });
    await mp.goto(`${BASE}${groupUrl}/expenses/new`);
    await shoot(mp, "m-07-expense-new-simple.png", { full: true });
    await mp.getByRole("button", { name: "آیتمی (فاکتور)" }).click();
    await mp.waitForTimeout(300);
    metrics.itemizedForm = await mp.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      screens: +(document.documentElement.scrollHeight / window.innerHeight).toFixed(1),
      inputCount: document.querySelectorAll("input,select,textarea").length,
    }));
    await shoot(mp, "m-08-expense-new-itemized.png", { full: true });
    await mp.goto(`${BASE}${groupUrl}/expenses/${e1Id}`);
    await shoot(mp, "m-09-expense-detail-simple.png", { full: true });
    await mp.goto(`${BASE}${groupUrl}/expenses/${e4Id}`);
    await shoot(mp, "m-10-expense-detail-itemized.png", { full: true });
    await mp.goto(`${BASE}/app/notifications`);
    await shoot(mp, "m-11-notifications.png", { full: true });
    await mp.goto(`${BASE}${groupUrl}/reports`);
    await shoot(mp, "m-12-reports.png", { full: true });
    await mob.close();

    // ---------- mobile, dark ----------
    const dark = await browser.newContext({
      ...devices["Pixel 7"],
      locale: "fa-IR",
      storageState,
      colorScheme: "dark",
    });
    const dp = await dark.newPage();
    await dp.goto(`${BASE}${groupUrl}`);
    await shoot(dp, "m-13-group-dark.png");
    await dp.goto(`${BASE}${groupUrl}/expenses/new`);
    await shoot(dp, "m-14-expense-new-dark.png");
    await dp.goto(`${BASE}/app/notifications`);
    await shoot(dp, "m-15-notifications-dark.png");
    await dark.close();

    // ---------- desktop, light ----------
    const desk = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "fa-IR",
      storageState,
    });
    const kp = await desk.newPage();
    await kp.goto(`${BASE}/app`);
    await shoot(kp, "d-01-app-home.png");
    await kp.goto(`${BASE}${groupUrl}`);
    await shoot(kp, "d-02-group-full.png", { full: true });
    await kp.goto(`${BASE}${groupUrl}/expenses/new`);
    await shoot(kp, "d-03-expense-new-simple.png", { full: true });
    await kp.goto(`${BASE}${groupUrl}/expenses/${e4Id}`);
    await shoot(kp, "d-04-expense-detail-itemized.png", { full: true });
    await kp.goto(`${BASE}${groupUrl}/reports`);
    await shoot(kp, "d-05-reports.png");
    await desk.close();

    // ---------- desktop, logged-out ----------
    const deskAnon = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "fa-IR",
    });
    const lp = await deskAnon.newPage();
    await lp.goto(`${BASE}/`);
    await shoot(lp, "d-06-landing.png");
    await lp.goto(`${BASE}/privacy`);
    await shoot(lp, "d-07-privacy.png", { full: true });
    await deskAnon.close();

    await browser.close();
    fs.writeFileSync(path.join(OUT, "measurements.json"), JSON.stringify(metrics, null, 2));
    log("metrics", JSON.stringify(metrics));
  } finally {
    server.kill();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
