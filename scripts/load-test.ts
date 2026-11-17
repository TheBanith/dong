/**
 * Light load test (task T10.2; test-plan §7: balance computation over
 * 1,000 expenses < 300 ms).
 *
 * What it does:
 *   1. Registers a throwaway user through the real API (token read from
 *      the email outbox — the FakeEmailAdapter is active when no Mailjet
 *      keys are configured), creates a group with 6 members via the API.
 *   2. Bulk-seeds 1,000 expenses with SQL (EQUAL splits computed with the
 *      REAL finance module, so the deferred Σ triggers hold at commit).
 *      Seeding bypasses expense_versions/audit on purpose — only the
 *      balances/report read paths and the expense write path are measured.
 *   3. Fires a mixed workload at ~50 concurrent clients: balance reads,
 *      Jalali monthly-report reads, and expense writes (unique
 *      Idempotency-Keys), and prints p50/p95/max per endpoint.
 *
 * Usage: start the production build against the SAME database first, e.g.
 *   DATABASE_URL=... APP_DATABASE_URL=... PORT=3000 node .next/standalone/server.js
 * then:
 *   npx tsx scripts/load-test.ts
 * Env: LOAD_BASE_URL (default http://localhost:3000),
 *      LOAD_DATABASE_URL (default the local dong_dev owner URL).
 */
import { Pool } from "pg";

import { splitLargestRemainder } from "../src/modules/finance";

const BASE = process.env.LOAD_BASE_URL ?? "http://localhost:3000";
const DB_URL =
  process.env.LOAD_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev";
const CONCURRENCY = 50;
const SEED_EXPENSES = 1000;

const pool = new Pool({ connectionString: DB_URL });

interface Timed {
  endpoint: string;
  ms: number;
  status: number;
}
const timings: Timed[] = [];

async function timed(endpoint: string, fn: () => Promise<Response>): Promise<Response> {
  const start = performance.now();
  const res = await fn();
  timings.push({ endpoint, ms: performance.now() - start, status: res.status });
  return res;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function report(endpoint: string): void {
  const rows = timings.filter((t) => t.endpoint === endpoint);
  const times = rows.map((t) => t.ms).sort((a, b) => a - b);
  const errors = rows.filter((t) => t.status >= 400).length;
  const mean = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
  console.log(
    `${endpoint.padEnd(28)} n=${String(rows.length).padStart(4)}  errors=${errors}  ` +
      `p50=${percentile(times, 50).toFixed(0)}ms  p95=${percentile(times, 95).toFixed(0)}ms  ` +
      `max=${times[times.length - 1]?.toFixed(0)}ms  mean=${mean.toFixed(0)}ms`,
  );
}

async function main(): Promise<void> {
  const stamp = Date.now();
  const email = `load-${stamp}@load.test`;
  const password = "load-test-password-1";

  // 1) Register + login through the real API.
  const reg = await fetch(`${BASE}/api/v1/auth/register/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!reg.ok) throw new Error(`register/request: HTTP ${reg.status}`);
  const { rows } = await pool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = lower($1) ORDER BY created_at DESC LIMIT 1",
    [email],
  );
  const token = /[?&]token=([A-Za-z0-9_-]+)/.exec(rows[0].text_body)?.[1];
  if (!token) throw new Error("no registration token in outbox");
  const complete = await fetch(`${BASE}/api/v1/auth/register/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, display_name: "کاربر تست بار", password }),
  });
  if (!complete.ok) throw new Error(`register/complete: HTTP ${complete.status}`);
  const login = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw new Error(`login: HTTP ${login.status}`);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  if (!cookie.startsWith("dong_session=")) throw new Error("no session cookie");
  const auth = { Cookie: cookie, "Content-Type": "application/json" };

  // 2) Group + 5 guests via the API (6 members total).
  const groupRes = await fetch(`${BASE}/api/v1/groups`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ name: `گروه تست بار ${stamp}` }),
  });
  if (!groupRes.ok) throw new Error(`create group: HTTP ${groupRes.status}`);
  const groupId = (await groupRes.json()).group.id as string;
  for (let i = 1; i <= 5; i++) {
    const res = await fetch(`${BASE}/api/v1/groups/${groupId}/members`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ display_name: `عضو ${i}` }),
    });
    if (!res.ok) throw new Error(`add member ${i}: HTTP ${res.status}`);
  }
  const membersRes = await fetch(`${BASE}/api/v1/groups/${groupId}/members`, { headers: auth });
  const members = (await membersRes.json()).members as { id: string }[];
  if (members.length !== 6) throw new Error(`expected 6 members, got ${members.length}`);
  const memberIds = members.map((m) => m.id);
  const { rows: userRows } = await pool.query<{ id: string }>(
    "SELECT id FROM users WHERE lower(email) = lower($1)",
    [email],
  );
  const userId = userRows[0].id;

  // 3) Bulk-seed 1,000 expenses in ONE transaction (RLS context set to
  //    the owner-member; deferred triggers verify the sums at commit).
  const today = new Date().toISOString().slice(0, 10);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    for (let i = 0; i < SEED_EXPENSES; i++) {
      const total = BigInt(10_000 + (i % 90) * 1_000);
      const payer = memberIds[i % memberIds.length];
      const shares = splitLargestRemainder(
        total,
        memberIds.map((memberId) => ({ memberId, weight: 1n })),
      );
      const { rows: exp } = await client.query<{ id: string }>(
        `INSERT INTO expenses (group_id, created_by_member_id, description, total_amount, split_method, expense_date)
         VALUES ($1, $2, $3, $4, 'EQUAL', $5) RETURNING id`,
        [groupId, memberIds[0], `هزینهٔ بذری ${i}`, total.toString(), today],
      );
      await client.query(
        "INSERT INTO expense_payers (expense_id, group_id, member_id, amount) VALUES ($1, $2, $3, $4)",
        [exp[0].id, groupId, payer, total.toString()],
      );
      for (const share of shares) {
        await client.query(
          "INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount) VALUES ($1, $2, $3, $4)",
          [exp[0].id, groupId, share.memberId, share.share.toString()],
        );
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  // Fresh planner statistics, like production autovacuum keeps (Phase 4 note).
  await pool.query("ANALYZE expenses, expense_payers, expense_splits");
  console.log(`seeded ${SEED_EXPENSES} expenses in group ${groupId} (6 members)`);

  // 4) Mixed workload at ~50 concurrent clients.
  const jalali = new Intl.DateTimeFormat("en-u-ca-persian", {
    year: "numeric",
    month: "numeric",
    timeZone: "Asia/Tehran",
  }).formatToParts(new Date());
  const jy = jalali.find((p) => p.type === "year")?.value;
  const jm = jalali.find((p) => p.type === "month")?.value;

  let writeSeq = 0;
  const jobs: (() => Promise<void>)[] = [];
  const push = (n: number, fn: () => Promise<void>) => {
    for (let i = 0; i < n; i++) jobs.push(fn);
  };
  push(150, async () => {
    await timed("GET balances", () =>
      fetch(`${BASE}/api/v1/groups/${groupId}/balances`, { headers: auth }),
    );
  });
  push(100, async () => {
    await timed("GET reports/monthly", () =>
      fetch(`${BASE}/api/v1/groups/${groupId}/reports/monthly?year=${jy}&month=${jm}`, {
        headers: auth,
      }),
    );
  });
  push(50, async () => {
    const seq = ++writeSeq;
    await timed("POST expenses", () =>
      fetch(`${BASE}/api/v1/groups/${groupId}/expenses`, {
        method: "POST",
        headers: { ...auth, "Idempotency-Key": `load-${stamp}-${seq}` },
        body: JSON.stringify({
          description: `هزینهٔ بار ${seq}`,
          total_amount: 12000,
          expense_date: today,
          category_id: null,
          note: null,
          split_method: "EQUAL",
          payers: [{ member_id: memberIds[0], amount: 12000 }],
          participants: memberIds.map((member_id) => ({ member_id })),
        }),
      }),
    );
  });

  // Shuffle deterministically-ish so reads and writes interleave.
  jobs.sort(() => Math.random() - 0.5);
  let cursor = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      await job();
    }
  });
  const started = performance.now();
  await Promise.all(workers);
  const wallSec = ((performance.now() - started) / 1000).toFixed(1);

  console.log(`\nworkload: ${jobs.length} requests, concurrency ${CONCURRENCY}, wall ${wallSec}s`);
  report("GET balances");
  report("GET reports/monthly");
  report("POST expenses");

  // Invariant spot-check: Σ balances must be exactly 0 (P4).
  const final = await fetch(`${BASE}/api/v1/groups/${groupId}/balances`, { headers: auth });
  const body = await final.json();
  console.log(`Σ balances after load: ${body.total} (must be 0)`);
  if (body.total !== 0) throw new Error("balance invariant violated");
}

main()
  .catch((err) => {
    console.error("[load-test] FAILED", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
