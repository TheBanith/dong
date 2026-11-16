import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 5 integration tests against the REAL local PostgreSQL (dong_test):
 * settlements (BAL-2/BAL-3) and Simplify Debts (BAL-4) over the
 * financial-rules §۵/§۶ golden scenario — the §۷ worked example end-to-end
 * (record C→A 30,000 → balances A +10,000 / B −10,000 / C 0 → void →
 * balances restored), idempotency (ADR-008), the validation matrix, void
 * permissions, and the DB-level guarantees of migration 0004 (CHECKs,
 * composite FKs, immutability triggers, FORCE RLS) proven with direct
 * SQL as both the owner role and the app role.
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

import { FixedClock } from "@/adapters/clock";

import {
  APP_TEST_DATABASE_URL,
  ensureTestMigrations,
  testPool,
  tokenFromOutboxBody,
  truncateAuthTables,
  truncateExpenseTables,
  truncateGroupTables,
  truncateSettlementTables,
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type MemberService = typeof import("@/modules/members/service");
type ExpenseService = typeof import("@/modules/expenses/service");
type BalancesService = typeof import("@/modules/balances/service");
type SettlementsService = typeof import("@/modules/settlements/service");
type Idempotency = typeof import("@/modules/expenses/idempotency");
type DbModule = typeof import("@/db");

let auth: AuthService;
let groups: GroupService;
let members: MemberService;
let expenses: ExpenseService;
let balances: BalancesService;
let settlements: SettlementsService;
let idempotency: Idempotency;
let dbModule: DbModule;

const appPool = new Pool({ connectionString: APP_TEST_DATABASE_URL });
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
  guestMember: string;
  otherGroupMember: string; // a member of a DIFFERENT group (cross-group tests)
}

/** Group with OWNER A + registered members B, C, D (invite→claim) + one pure guest. */
async function buildFixture(): Promise<Fixture> {
  const owner = await registerUser("a@set.example", "الف");
  const group = await groups.createGroup(owner.userId, { name: "گروه تسویه" });
  const groupId = group.group.id;

  async function claim(email: string, name: string): Promise<{ userId: string; memberId: string }> {
    const user = await registerUser(email, name);
    const guest = await members.addGuestMember(owner.userId, groupId, { displayName: name });
    await members.inviteMember(owner.userId, groupId, guest.id, { email });
    const token = await inviteTokenFor(email);
    const { member } = await members.acceptInvitation(user.userId, { token });
    return { userId: user.userId, memberId: member.id };
  }

  const b = await claim("b@set.example", "ب");
  const c = await claim("c@set.example", "ج");
  const d = await claim("d@set.example", "د");
  const outsider = await registerUser("outsider@set.example", "غریبه");
  const guest = await members.addGuestMember(owner.userId, groupId, { displayName: "مهمان" });

  const other = await groups.createGroup(outsider.userId, { name: "گروه دیگر" });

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
    otherGroupMember: other.member.id,
  };
}

type ExpenseInput = import("@/modules/expenses/service").ExpenseInput;
type SettlementInput = import("@/modules/settlements/service").SettlementInput;

let keyCounter = 0;
function writeCtx(path: string): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `set-key-${keyCounter}`,
    requestHash: idempotency.hashRequest("POST", path, { n: keyCounter }),
  };
}

/** A write context whose hash is derived from the ACTUAL body (replay tests). */
function bodyCtx(
  path: string,
  key: string,
  body: unknown,
): { idempotencyKey: string; requestHash: string } {
  return { idempotencyKey: key, requestHash: idempotency.hashRequest("POST", path, body) };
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

/** The golden scenario of financial-rules §۵/§۶ (same as Phase 4). */
async function buildGoldenScenario(f: Fixture): Promise<void> {
  const all = [{ memberId: f.aMember }, { memberId: f.bMember }, { memberId: f.cMember }];
  await expenses.createExpense(
    f.ownerId,
    f.groupId,
    expenseInput({
      totalAmount: 90_000n,
      payers: [{ memberId: f.aMember, amount: 90_000n }],
      participants: all,
    }),
    writeCtx("/expenses"),
  );
  await expenses.createExpense(
    f.ownerId,
    f.groupId,
    expenseInput({
      totalAmount: 60_000n,
      payers: [{ memberId: f.bMember, amount: 60_000n }],
      participants: all,
    }),
    writeCtx("/expenses"),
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
    writeCtx("/expenses"),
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
    writeCtx("/expenses"),
  );
}

function settlementInput(overrides: Partial<SettlementInput> = {}): SettlementInput {
  return {
    payerMemberId: "",
    receiverMemberId: "",
    amount: 1_000n,
    settledOn: "2026-11-16",
    note: null,
    ...overrides,
  };
}

async function balancesByMember(userId: string, groupId: string): Promise<Map<string, number>> {
  const result = await balances.getGroupBalances(userId, groupId);
  expect(result.total).toBe(0);
  return new Map(result.balances.map((b) => [b.member_id, b.balance]));
}

async function expectApiError(
  promise: Promise<unknown>,
  code: string,
  status: number,
): Promise<void> {
  try {
    await promise;
    expect.unreachable(`expected ApiError ${code}`);
  } catch (err) {
    const e = err as { code?: string; status?: number };
    expect(e.code).toBe(code);
    expect(e.status).toBe(status);
  }
}

let f: Fixture;

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  expenses = await import("@/modules/expenses/service");
  balances = await import("@/modules/balances/service");
  settlements = await import("@/modules/settlements/service");
  idempotency = await import("@/modules/expenses/idempotency");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateSettlementTables();
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
  f = await buildFixture();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await appPool.end();
  await testPool.end();
});

describe("settlements — the §۷ worked example end-to-end", () => {
  it("C pays A 30,000 → A +10,000 / B −10,000 / C 0; void restores the golden balances", async () => {
    await buildGoldenScenario(f);
    let byMember = await balancesByMember(f.ownerId, f.groupId);
    expect(byMember.get(f.aMember)).toBe(40_000);
    expect(byMember.get(f.bMember)).toBe(-10_000);
    expect(byMember.get(f.cMember)).toBe(-30_000);

    // Suggestions for the golden balances (display-only): C→A 30,000 then B→A 10,000.
    const suggestions = await settlements.getSettlementSuggestions(f.ownerId, f.groupId);
    expect(suggestions.suggestions).toEqual([
      { from_member_id: f.cMember, to_member_id: f.aMember, amount: 30_000 },
      { from_member_id: f.bMember, to_member_id: f.aMember, amount: 10_000 },
    ]);
    // Display-only: asking for suggestions created nothing (BAL-4).
    expect((await settlements.listSettlements(f.ownerId, f.groupId)).settlements).toHaveLength(0);

    // C records the settlement of 30,000 to A (any active member may record).
    const created = await settlements.createSettlement(
      f.memberCId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember, amount: 30_000n }),
      writeCtx("/settlements"),
    );
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      payer_member_id: f.cMember,
      receiver_member_id: f.aMember,
      amount: 30_000,
      status: "ACTIVE",
      created_by_member_id: f.cMember,
    });

    byMember = await balancesByMember(f.ownerId, f.groupId);
    expect(byMember.get(f.aMember)).toBe(10_000);
    expect(byMember.get(f.bMember)).toBe(-10_000);
    expect(byMember.get(f.cMember)).toBe(0);

    // Remaining suggestion: only B→A 10,000.
    const after = await settlements.getSettlementSuggestions(f.ownerId, f.groupId);
    expect(after.suggestions).toEqual([
      { from_member_id: f.bMember, to_member_id: f.aMember, amount: 10_000 },
    ]);

    // Void it (creator) → balances return to the golden values.
    const voided = await settlements.voidSettlement(
      f.memberCId,
      f.groupId,
      created.body.id,
      { reason: "ثبت اشتباه" },
      writeCtx("/void"),
    );
    expect(voided.body).toMatchObject({
      status: "VOIDED",
      void_reason: "ثبت اشتباه",
      voided_by_member_id: f.cMember,
    });
    byMember = await balancesByMember(f.ownerId, f.groupId);
    expect(byMember.get(f.aMember)).toBe(40_000);
    expect(byMember.get(f.bMember)).toBe(-10_000);
    expect(byMember.get(f.cMember)).toBe(-30_000);
  });

  it("a settlement larger than the debt is allowed (BAL-3) and balances follow", async () => {
    await buildGoldenScenario(f);
    await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember, amount: 999_999n }),
      writeCtx("/settlements"),
    );
    const byMember = await balancesByMember(f.ownerId, f.groupId);
    expect(byMember.get(f.cMember)).toBe(-30_000 + 999_999);
    expect(byMember.get(f.aMember)).toBe(40_000 - 999_999);
    expect(byMember.get(f.bMember)).toBe(-10_000);
  });

  it("settling in full lets a member be deactivated (DEC-2026-11-17-A interplay)", async () => {
    await buildGoldenScenario(f);
    // B owes 10,000 — deactivation is blocked while the balance is non-zero.
    await expectApiError(
      members.deactivateMember(f.ownerId, f.groupId, f.bMember),
      "MEMBER_HAS_BALANCE",
      422,
    );
    await settlements.createSettlement(
      f.memberBId,
      f.groupId,
      settlementInput({ payerMemberId: f.bMember, receiverMemberId: f.aMember, amount: 10_000n }),
      writeCtx("/settlements"),
    );
    const deactivated = await members.deactivateMember(f.ownerId, f.groupId, f.bMember);
    expect(deactivated.status).toBe("INACTIVE");
  });
});

describe("settlements — idempotency (ADR-008)", () => {
  it("replaying a create returns the stored response and creates exactly one row", async () => {
    const input = settlementInput({
      payerMemberId: f.cMember,
      receiverMemberId: f.aMember,
      amount: 5_000n,
    });
    const ctx = bodyCtx("/settlements", "replay-key-1", { ...input, amount: "5000" });
    const first = await settlements.createSettlement(f.ownerId, f.groupId, input, ctx);
    const replay = await settlements.createSettlement(f.ownerId, f.groupId, input, ctx);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    const list = await settlements.listSettlements(f.ownerId, f.groupId);
    expect(list.settlements).toHaveLength(1);
  });

  it("the same key with a different body → 409 IDEMPOTENCY_KEY_REUSED", async () => {
    const input = settlementInput({
      payerMemberId: f.cMember,
      receiverMemberId: f.aMember,
      amount: 5_000n,
    });
    await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      input,
      bodyCtx("/settlements", "reuse-key-1", { amount: "5000" }),
    );
    await expectApiError(
      settlements.createSettlement(
        f.ownerId,
        f.groupId,
        settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember, amount: 6_000n }),
        bodyCtx("/settlements", "reuse-key-1", { amount: "6000" }),
      ),
      "IDEMPOTENCY_KEY_REUSED",
      409,
    );
  });

  it("replaying a void returns the stored response instead of ALREADY_VOIDED", async () => {
    const created = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember }),
      writeCtx("/settlements"),
    );
    const ctx = bodyCtx("/void", "void-replay-1", { reason: "دلیل" });
    const first = await settlements.voidSettlement(
      f.ownerId,
      f.groupId,
      created.body.id,
      { reason: "دلیل" },
      ctx,
    );
    const replay = await settlements.voidSettlement(
      f.ownerId,
      f.groupId,
      created.body.id,
      { reason: "دلیل" },
      ctx,
    );
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
  });
});

describe("settlements — validation matrix", () => {
  it("payer = receiver → 422 SAME_MEMBER", async () => {
    await expectApiError(
      settlements.createSettlement(
        f.ownerId,
        f.groupId,
        settlementInput({ payerMemberId: f.aMember, receiverMemberId: f.aMember }),
        writeCtx("/settlements"),
      ),
      "SAME_MEMBER",
      422,
    );
  });

  it("a member of another group → 422 MEMBER_NOT_IN_GROUP", async () => {
    await expectApiError(
      settlements.createSettlement(
        f.ownerId,
        f.groupId,
        settlementInput({ payerMemberId: f.otherGroupMember, receiverMemberId: f.aMember }),
        writeCtx("/settlements"),
      ),
      "MEMBER_NOT_IN_GROUP",
      422,
    );
  });

  it("an INACTIVE member cannot take part → 422 MEMBER_INACTIVE", async () => {
    await members.deactivateMember(f.ownerId, f.groupId, f.dMember); // zero balance
    await expectApiError(
      settlements.createSettlement(
        f.ownerId,
        f.groupId,
        settlementInput({ payerMemberId: f.dMember, receiverMemberId: f.aMember }),
        writeCtx("/settlements"),
      ),
      "MEMBER_INACTIVE",
      422,
    );
  });

  it("settled_on in the future → 422 INVALID_DATE (Clock adapter)", async () => {
    const clock = new FixedClock(new Date("2026-11-16T12:00:00Z"));
    await expectApiError(
      settlements.createSettlement(
        f.ownerId,
        f.groupId,
        settlementInput({
          payerMemberId: f.cMember,
          receiverMemberId: f.aMember,
          settledOn: "2026-11-17",
        }),
        { ...writeCtx("/settlements"), clock },
      ),
      "INVALID_DATE",
      422,
    );
    // Today itself is fine, and an omitted date defaults to Tehran today.
    const ok = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({
        payerMemberId: f.cMember,
        receiverMemberId: f.aMember,
        settledOn: "2026-11-16",
      }),
      { ...writeCtx("/settlements"), clock },
    );
    expect(ok.body.settled_on).toBe("2026-11-16");
    const defaulted = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember, settledOn: null }),
      { ...writeCtx("/settlements"), clock },
    );
    expect(defaulted.body.settled_on).toBe("2026-11-16");
  });

  it("a non-member caller → 404 GROUP_NOT_FOUND; an inactive caller → 403 MEMBER_INACTIVE", async () => {
    await expectApiError(
      settlements.createSettlement(
        f.outsiderId,
        f.groupId,
        settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember }),
        writeCtx("/settlements"),
      ),
      "GROUP_NOT_FOUND",
      404,
    );
    await members.deactivateMember(f.ownerId, f.groupId, f.dMember);
    await expectApiError(
      settlements.listSettlements(f.memberDId, f.groupId),
      "MEMBER_INACTIVE",
      403,
    );
  });

  it("an INVITED guest can be a settlement party (Phase 3 participation rule)", async () => {
    const created = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({
        payerMemberId: f.guestMember,
        receiverMemberId: f.aMember,
        amount: 2_000n,
      }),
      writeCtx("/settlements"),
    );
    expect(created.status).toBe(201);
  });
});

describe("settlements — void permissions and list", () => {
  it("only the creator or an Admin+ may void; a second void → 409 ALREADY_VOIDED", async () => {
    const created = await settlements.createSettlement(
      f.ownerId, // created by A (the owner-member)
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember }),
      writeCtx("/settlements"),
    );
    // B is a plain MEMBER and not the creator → 403 FORBIDDEN.
    await expectApiError(
      settlements.voidSettlement(
        f.memberBId,
        f.groupId,
        created.body.id,
        { reason: "x" },
        writeCtx("/void"),
      ),
      "FORBIDDEN",
      403,
    );
    // Promote B to ADMIN → may void another member's settlement.
    await members.changeMemberRole(f.ownerId, f.groupId, f.bMember, { role: "ADMIN" });
    const voided = await settlements.voidSettlement(
      f.memberBId,
      f.groupId,
      created.body.id,
      { reason: "اصلاح" },
      writeCtx("/void"),
    );
    expect(voided.body.status).toBe("VOIDED");
    expect(voided.body.voided_by_member_id).toBe(f.bMember);
    // Second void (fresh key) → 409.
    await expectApiError(
      settlements.voidSettlement(
        f.ownerId,
        f.groupId,
        created.body.id,
        { reason: "دوباره" },
        writeCtx("/void"),
      ),
      "ALREADY_VOIDED",
      409,
    );
  });

  it("voiding a settlement of another group / unknown id → 404 SETTLEMENT_NOT_FOUND", async () => {
    const created = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember }),
      writeCtx("/settlements"),
    );
    await expectApiError(
      settlements.voidSettlement(
        f.outsiderId, // outsider is the owner of the OTHER group, not a member here
        f.groupId,
        created.body.id,
        { reason: "x" },
        writeCtx("/void"),
      ),
      "GROUP_NOT_FOUND",
      404,
    );
    await expectApiError(
      settlements.voidSettlement(
        f.ownerId,
        f.groupId,
        "00000000-0000-0000-0000-000000000000",
        { reason: "x" },
        writeCtx("/void"),
      ),
      "SETTLEMENT_NOT_FOUND",
      404,
    );
  });

  it("list: member filter matches payer OR receiver; voided entries are included and marked", async () => {
    const s1 = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember, amount: 1_000n }),
      writeCtx("/settlements"),
    );
    await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.bMember, receiverMemberId: f.cMember, amount: 2_000n }),
      writeCtx("/settlements"),
    );
    await settlements.voidSettlement(
      f.ownerId,
      f.groupId,
      s1.body.id,
      { reason: "لغو" },
      writeCtx("/void"),
    );

    const all = await settlements.listSettlements(f.ownerId, f.groupId);
    expect(all.settlements).toHaveLength(2);
    expect(all.settlements.find((s) => s.id === s1.body.id)?.status).toBe("VOIDED");

    const forC = await settlements.listSettlements(f.ownerId, f.groupId, { memberId: f.cMember });
    expect(forC.settlements).toHaveLength(2); // receiver in one, payer in the other
    const forA = await settlements.listSettlements(f.ownerId, f.groupId, { memberId: f.aMember });
    expect(forA.settlements).toHaveLength(1);
    const forD = await settlements.listSettlements(f.ownerId, f.groupId, { memberId: f.dMember });
    expect(forD.settlements).toHaveLength(0);
  });

  it("audit events are written for create and void (GRP-7)", async () => {
    const created = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember }),
      writeCtx("/settlements"),
    );
    await settlements.voidSettlement(
      f.ownerId,
      f.groupId,
      created.body.id,
      { reason: "r" },
      writeCtx("/void"),
    );
    const { rows } = await testPool.query<{ event_type: string }>(
      "SELECT event_type FROM audit_events WHERE entity_id = $1 ORDER BY created_at ASC",
      [created.body.id],
    );
    expect(rows.map((r) => r.event_type)).toEqual(["SETTLEMENT_CREATED", "SETTLEMENT_VOIDED"]);
  });
});

describe("settlements — DB-level guarantees (direct SQL, migration 0004)", () => {
  async function createViaService(): Promise<string> {
    const created = await settlements.createSettlement(
      f.ownerId,
      f.groupId,
      settlementInput({ payerMemberId: f.cMember, receiverMemberId: f.aMember, amount: 3_000n }),
      writeCtx("/settlements"),
    );
    return created.body.id;
  }

  /** Runs fn in a transaction as the given user (FORCE RLS context). */
  async function asUser<T>(
    pool: Pool,
    userId: string,
    fn: (client: import("pg").PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  it("CHECK: payer = receiver and amount ≤ 0 are rejected by the database", async () => {
    // Each failing statement gets its own transaction (a failed statement
    // aborts its transaction in Postgres).
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(
        client.query(
          `INSERT INTO settlements (group_id, payer_member_id, receiver_member_id, amount, settled_on, created_by_member_id)
           VALUES ($1, $2, $2, 1000, DATE '2026-11-16', $2)`,
          [f.groupId, f.aMember],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(
        client.query(
          `INSERT INTO settlements (group_id, payer_member_id, receiver_member_id, amount, settled_on, created_by_member_id)
           VALUES ($1, $2, $3, 0, DATE '2026-11-16', $2)`,
          [f.groupId, f.aMember, f.bMember],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });
  });

  it("composite FK: a member of another group is rejected by the database", async () => {
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(
        client.query(
          `INSERT INTO settlements (group_id, payer_member_id, receiver_member_id, amount, settled_on, created_by_member_id)
           VALUES ($1, $2, $3, 1000, DATE '2026-11-16', $4)`,
          [f.groupId, f.otherGroupMember, f.aMember, f.aMember],
        ),
      ).rejects.toMatchObject({ code: "23503" });
    });
  });

  it("immutability: UPDATE of a financial field fails; DELETE fails (owner role)", async () => {
    const id = await createViaService();
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(
        client.query("UPDATE settlements SET amount = 1 WHERE id = $1", [id]),
      ).rejects.toThrow(/immutable/);
    });
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(
        client.query("UPDATE settlements SET note = 'x' WHERE id = $1", [id]),
      ).rejects.toThrow(/immutable/);
    });
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(client.query("DELETE FROM settlements WHERE id = $1", [id])).rejects.toThrow(
        /immutable/,
      );
    });
  });

  it("immutability: the ACTIVE → VOIDED transition succeeds via SQL; voiding without void fields fails the CHECK", async () => {
    const id = await createViaService();
    await asUser(testPool, f.ownerId, async (client) => {
      await expect(
        client.query("UPDATE settlements SET status = 'VOIDED' WHERE id = $1", [id]),
      ).rejects.toMatchObject({ code: "23514" });
    });
    await asUser(testPool, f.ownerId, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE settlements
            SET status = 'VOIDED', voided_by_member_id = $2, voided_at = now(), void_reason = 'مستقیم'
          WHERE id = $1`,
        [id, f.aMember],
      );
      expect(rowCount).toBe(1);
      // And a VOIDED row is frozen entirely.
      await expect(
        client.query("UPDATE settlements SET void_reason = 'دیگر' WHERE id = $1", [id]),
      ).rejects.toThrow(/immutable/);
    });
  });

  it("app role: no DELETE grant, trigger blocks UPDATE, RLS hides other groups", async () => {
    const id = await createViaService();
    // DELETE is not granted to dong_app at all.
    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [f.ownerId]);
      await expect(
        client.query("DELETE FROM settlements WHERE id = $1", [id]),
      ).rejects.toMatchObject({
        code: "42501",
      });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    // UPDATE of amount reaches the row (owner is a member) but the trigger rejects it.
    await asUser(appPool, f.ownerId, async (c) => {
      await expect(
        c.query("UPDATE settlements SET amount = 1 WHERE id = $1", [id]),
      ).rejects.toThrow(/immutable/);
    });
    // RLS: an outsider's context (and no context) sees zero settlements.
    await asUser(appPool, f.outsiderId, async (c) => {
      const { rows } = await c.query("SELECT id FROM settlements");
      expect(rows).toHaveLength(0);
    });
    const bare = await appPool.connect();
    try {
      const { rows } = await bare.query("SELECT id FROM settlements");
      expect(rows).toHaveLength(0);
    } finally {
      bare.release();
    }
  });

  it("schema: settlements has no currency column (financial-rules §10.1)", async () => {
    const { rows } = await testPool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'settlements'",
    );
    expect(rows.map((r) => r.column_name)).not.toContain("currency_id");
    expect(rows.map((r) => r.column_name)).not.toContain("currency");
  });
});
