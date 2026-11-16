import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 4 integration tests against the REAL local PostgreSQL (dong_test):
 * the balances endpoint (service layer) over the financial-rules §5/§6
 * golden scenario built end-to-end through the Phase 3 expense service,
 * soft-delete recomputation (test-plan §۳ property 7), BAL-4 member
 * inclusion, the Phase 2 membership contract (404 / 403), the T4.4
 * deactivation balance rule, and the 1000-expense performance target
 * (spec §۷: balance computation for 1000 expenses < 300 ms).
 *
 * App modules read DATABASE_URL at import time, so the environment is
 * pointed at dong_test BEFORE dynamic imports happen (beforeAll).
 */

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_test";
process.env.APP_DATABASE_URL =
  process.env.APP_TEST_DATABASE_URL ??
  "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_test";
process.env.APP_BASE_URL = "http://localhost:3000";

import {
  ensureTestMigrations,
  testPool,
  tokenFromOutboxBody,
  truncateAuthTables,
  truncateExpenseTables,
  truncateGroupTables,
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type MemberService = typeof import("@/modules/members/service");
type ExpenseService = typeof import("@/modules/expenses/service");
type BalancesService = typeof import("@/modules/balances/service");
type Idempotency = typeof import("@/modules/expenses/idempotency");
type DbModule = typeof import("@/db");

let auth: AuthService;
let groups: GroupService;
let members: MemberService;
let expenses: ExpenseService;
let balances: BalancesService;
let idempotency: Idempotency;
let dbModule: DbModule;

const PASSWORD = "sup3r-secret-pw";

async function registerUser(email: string, displayName: string): Promise<{ userId: string }> {
  await auth.requestRegistration(email);
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  expect(rows).toHaveLength(1);
  const raw = tokenFromOutboxBody(rows[0].text_body);
  const { user } = await auth.completeRegistration({ token: raw, displayName, password: PASSWORD });
  return { userId: user.id };
}

async function inviteTokenFor(email: string): Promise<string> {
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  expect(rows).toHaveLength(1);
  return tokenFromOutboxBody(rows[0].text_body);
}

interface Fixture {
  groupId: string;
  ownerId: string; // user A
  memberBId: string;
  memberCId: string;
  memberDId: string;
  outsiderId: string;
  aMember: string;
  bMember: string;
  cMember: string;
  dMember: string;
  guestMember: string; // pure guest, never any financial activity
}

/** Group with OWNER A + registered members B, C, D (invite→claim) + one pure guest. */
async function buildFixture(): Promise<Fixture> {
  const owner = await registerUser("a@bal.example", "الف");
  const group = await groups.createGroup(owner.userId, { name: "گروه بالانس" });
  const groupId = group.group.id;

  async function claim(email: string, name: string): Promise<{ userId: string; memberId: string }> {
    const user = await registerUser(email, name);
    const guest = await members.addGuestMember(owner.userId, groupId, { displayName: name });
    await members.inviteMember(owner.userId, groupId, guest.id, { email });
    const token = await inviteTokenFor(email);
    const { member } = await members.acceptInvitation(user.userId, { token });
    return { userId: user.userId, memberId: member.id };
  }

  const b = await claim("b@bal.example", "ب");
  const c = await claim("c@bal.example", "ج");
  const d = await claim("d@bal.example", "د");
  const outsider = await registerUser("outsider@bal.example", "غریبه");
  const guest = await members.addGuestMember(owner.userId, groupId, { displayName: "مهمان" });

  return {
    groupId,
    ownerId: owner.userId,
    memberBId: b.userId,
    memberCId: c.userId,
    memberDId: d.userId,
    outsiderId: outsider.userId,
    aMember: group.member.id,
    bMember: b.memberId,
    cMember: c.memberId,
    dMember: d.memberId,
    guestMember: guest.id,
  };
}

type ExpenseInput = import("@/modules/expenses/service").ExpenseInput;

let keyCounter = 0;
function writeCtx(): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `bal-key-${keyCounter}`,
    requestHash: idempotency.hashRequest("POST", "/test", { n: keyCounter }),
  };
}

function expenseInput(
  overrides: Partial<ExpenseInput> & Pick<ExpenseInput, "totalAmount" | "payers" | "participants">,
): ExpenseInput {
  return {
    description: "هزینهٔ سناریو",
    expenseDate: "2026-11-16",
    categoryId: null,
    note: null,
    splitMethod: "EQUAL",
    ...overrides,
  };
}

/**
 * The golden scenario of financial-rules §5/§6:
 *   e1: A pays 90,000 EQUAL · e2: B pays 60,000 EQUAL
 *   e3: A 20,000 + B 10,000 (multi-payer) EQUAL · e4: C pays 60,000 SHARES 1:2:3
 * Returns the created expense ids (e2's id is needed by the delete test).
 */
async function buildGoldenScenario(f: Fixture): Promise<{ e2Id: string }> {
  const all = [{ memberId: f.aMember }, { memberId: f.bMember }, { memberId: f.cMember }];
  await expenses.createExpense(
    f.ownerId,
    f.groupId,
    expenseInput({
      totalAmount: 90_000n,
      payers: [{ memberId: f.aMember, amount: 90_000n }],
      participants: all,
    }),
    writeCtx(),
  );
  const e2 = await expenses.createExpense(
    f.ownerId,
    f.groupId,
    expenseInput({
      totalAmount: 60_000n,
      payers: [{ memberId: f.bMember, amount: 60_000n }],
      participants: all,
    }),
    writeCtx(),
  );
  await expenses.createExpense(
    f.ownerId,
    f.groupId,
    expenseInput({
      totalAmount: 30_000n,
      payers: [
        { memberId: f.aMember, amount: 20_000n },
        { memberId: f.bMember, amount: 10_000n },
      ],
      participants: all,
    }),
    writeCtx(),
  );
  await expenses.createExpense(
    f.ownerId,
    f.groupId,
    expenseInput({
      totalAmount: 60_000n,
      splitMethod: "SHARES",
      payers: [{ memberId: f.cMember, amount: 60_000n }],
      participants: [
        { memberId: f.aMember, weight: 1n },
        { memberId: f.bMember, weight: 2n },
        { memberId: f.cMember, weight: 3n },
      ],
    }),
    writeCtx(),
  );
  return { e2Id: e2.body.id };
}

async function expectApiError(
  promise: Promise<unknown>,
  code: string,
  status: number,
): Promise<{ fields?: Record<string, string> }> {
  try {
    await promise;
    expect.unreachable(`expected ApiError ${code}`);
  } catch (err) {
    const e = err as { code?: string; status?: number; fields?: Record<string, string> };
    expect(e.code).toBe(code);
    expect(e.status).toBe(status);
    return e;
  }
  throw new Error("unreachable");
}

let f: Fixture;

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  expenses = await import("@/modules/expenses/service");
  balances = await import("@/modules/balances/service");
  idempotency = await import("@/modules/expenses/idempotency");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
  f = await buildFixture();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("GET /groups/{id}/balances — golden scenario (financial-rules §5/§6)", () => {
  it("returns exactly A +40,000 / B −10,000 / C −30,000 and total 0", async () => {
    await buildGoldenScenario(f);
    const result = await balances.getGroupBalances(f.ownerId, f.groupId);

    expect(result.group_id).toBe(f.groupId);
    expect(result.total).toBe(0);
    const byMember = new Map(result.balances.map((b) => [b.member_id, b]));
    expect(byMember.get(f.aMember)).toMatchObject({
      paid_total: 110_000,
      share_total: 70_000,
      balance: 40_000,
    });
    expect(byMember.get(f.bMember)).toMatchObject({
      paid_total: 70_000,
      share_total: 80_000,
      balance: -10_000,
    });
    expect(byMember.get(f.cMember)).toMatchObject({
      paid_total: 60_000,
      share_total: 90_000,
      balance: -30_000,
    });
    // BAL-4: members without any activity are present with 0.
    expect(byMember.get(f.guestMember)).toMatchObject({
      paid_total: 0,
      share_total: 0,
      balance: 0,
    });
    expect(byMember.get(f.dMember)).toMatchObject({ balance: 0 });
    expect(result.balances).toHaveLength(5);
  });

  it("any active member can read the balances (not only the owner)", async () => {
    await buildGoldenScenario(f);
    const result = await balances.getGroupBalances(f.memberBId, f.groupId);
    expect(result.total).toBe(0);
    expect(result.balances.find((b) => b.member_id === f.aMember)?.balance).toBe(40_000);
  });

  it("soft-deleting an expense recomputes balances; Σ stays 0 (property 7)", async () => {
    const { e2Id } = await buildGoldenScenario(f);
    await expenses.deleteExpense(f.ownerId, f.groupId, e2Id, writeCtx());

    const result = await balances.getGroupBalances(f.ownerId, f.groupId);
    const byMember = new Map(result.balances.map((b) => [b.member_id, b.balance]));
    // Without e2 (B paid 60,000, shares 20,000 each):
    // A: paid 110,000 − share 50,000 = +60,000
    // B: paid  10,000 − share 60,000 = −50,000
    // C: paid  60,000 − share 70,000 = −10,000
    expect(byMember.get(f.aMember)).toBe(60_000);
    expect(byMember.get(f.bMember)).toBe(-50_000);
    expect(byMember.get(f.cMember)).toBe(-10_000);
    expect(result.total).toBe(0);
  });

  it("a group with no expenses returns all members at 0 and total 0", async () => {
    const result = await balances.getGroupBalances(f.ownerId, f.groupId);
    expect(result.total).toBe(0);
    expect(result.balances).toHaveLength(5);
    expect(result.balances.every((b) => b.balance === 0)).toBe(true);
  });
});

describe("balances — membership contract (Phase 2)", () => {
  it("non-member → 404 GROUP_NOT_FOUND", async () => {
    await expectApiError(
      balances.getGroupBalances(f.outsiderId, f.groupId),
      "GROUP_NOT_FOUND",
      404,
    );
  });

  it("inactive member → 403 MEMBER_INACTIVE", async () => {
    // D has no expenses → zero balance → deactivation succeeds (T4.4).
    await members.deactivateMember(f.ownerId, f.groupId, f.dMember);
    await expectApiError(balances.getGroupBalances(f.memberDId, f.groupId), "MEMBER_INACTIVE", 403);
  });

  it("an inactive member still appears in the balance list (BAL-4)", async () => {
    await members.deactivateMember(f.ownerId, f.groupId, f.dMember);
    const result = await balances.getGroupBalances(f.ownerId, f.groupId);
    const d = result.balances.find((b) => b.member_id === f.dMember);
    expect(d).toMatchObject({ status: "INACTIVE", balance: 0 });
  });
});

describe("deactivation balance rule (T4.4)", () => {
  it("a debtor cannot be deactivated: 422 MEMBER_HAS_BALANCE with the balance in fields", async () => {
    await buildGoldenScenario(f);
    const err = await expectApiError(
      members.deactivateMember(f.ownerId, f.groupId, f.bMember),
      "MEMBER_HAS_BALANCE",
      422,
    );
    expect(err.fields?.balance).toBe("-10000");
    // And B is still ACTIVE afterwards.
    const list = await members.listMembers(f.ownerId, f.groupId);
    expect(list.find((m) => m.id === f.bMember)?.status).toBe("ACTIVE");
  });

  it("a creditor guest cannot be deactivated either", async () => {
    // Guest pays 30,000 EQUAL among A/B/C (guest is not a participant)
    // → guest balance = 30,000 paid − 0 share = +30,000.
    await expenses.createExpense(
      f.ownerId,
      f.groupId,
      expenseInput({
        totalAmount: 30_000n,
        payers: [{ memberId: f.guestMember, amount: 30_000n }],
        participants: [{ memberId: f.aMember }, { memberId: f.bMember }, { memberId: f.cMember }],
      }),
      writeCtx(),
    );
    const err = await expectApiError(
      members.deactivateMember(f.ownerId, f.groupId, f.guestMember),
      "MEMBER_HAS_BALANCE",
      422,
    );
    expect(err.fields?.balance).toBe("30000");
  });

  it("a zero-balance member deactivates exactly as before (Phase 2 behavior)", async () => {
    const deactivated = await members.deactivateMember(f.ownerId, f.groupId, f.guestMember);
    expect(deactivated.status).toBe("INACTIVE");
  });
});

describe("balances — performance (spec §7: 1000 expenses < 300 ms)", () => {
  it("computes balances over 1000 expenses within 300 ms", async () => {
    // Bulk-insert 1000 expenses (owner pays 30,000; A/B/C share 10,000
    // each) in ONE transaction — deferred triggers verify the sums at
    // commit. testPool is the table owner; FORCE RLS still applies, so
    // the owner's user context is set first (Phase 3 pattern).
    const client = await testPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [f.ownerId]);
      await client.query(
        `WITH new_expenses AS (
           INSERT INTO expenses (group_id, created_by_member_id, description, total_amount, split_method, expense_date)
           SELECT $1, $2, 'bulk', 30000, 'EQUAL', DATE '2026-11-16' FROM generate_series(1, 1000)
           RETURNING id
         ),
         p AS (
           INSERT INTO expense_payers (expense_id, group_id, member_id, amount)
           SELECT id, $1, $2, 30000 FROM new_expenses RETURNING expense_id
         ),
         s1 AS (
           INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount)
           SELECT id, $1, $2, 10000 FROM new_expenses RETURNING expense_id
         ),
         s2 AS (
           INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount)
           SELECT id, $1, $3, 10000 FROM new_expenses RETURNING expense_id
         ),
         s3 AS (
           INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount)
           SELECT id, $1, $4, 10000 FROM new_expenses RETURNING expense_id
         )
         SELECT (SELECT count(*) FROM p) AS payers,
                (SELECT count(*) FROM s1) + (SELECT count(*) FROM s2) + (SELECT count(*) FROM s3) AS splits`,
        [f.groupId, f.aMember, f.bMember, f.cMember],
      );
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    // A just-bulk-loaded table has no planner statistics yet (production
    // autovacuum/ANALYZE keeps them fresh; without them the planner picks
    // a nested loop over the RLS-filtered expenses scan — measured 12 s —
    // while the analyzed plan runs in ~30 ms). Refresh stats to measure
    // the steady-state computation cost the 300 ms target refers to.
    await testPool.query("ANALYZE expenses, expense_payers, expense_splits");

    await balances.getGroupBalances(f.ownerId, f.groupId); // warm-up
    const started = performance.now();
    const result = await balances.getGroupBalances(f.ownerId, f.groupId);
    const elapsedMs = performance.now() - started;

    const byMember = new Map(result.balances.map((b) => [b.member_id, b.balance]));
    expect(byMember.get(f.aMember)).toBe(20_000_000);
    expect(byMember.get(f.bMember)).toBe(-10_000_000);
    expect(byMember.get(f.cMember)).toBe(-10_000_000);
    expect(result.total).toBe(0);
    expect(elapsedMs).toBeLessThan(300);
  });
});
