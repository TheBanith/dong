import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 7 (feature 006) integration tests against the REAL local
 * PostgreSQL (dong_test): the itemized pipeline end-to-end — the
 * api-spec / financial-rules §4.3 golden expense (create → detail
 * breakdown → balances), edit recompute with versioning, preview
 * persistence-freedom, the C4/C5 validation surface, the extended
 * deferred constraint trigger via direct SQL (ADR-006), and RLS on the
 * new FORCE-RLS tables.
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
  APP_TEST_DATABASE_URL,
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
  ownerId: string;
  memberBId: string;
  memberCId: string;
  outsiderId: string;
  /** Role A of the golden example: salad eater + payer. */
  ownerMemberId: string;
  memberBMemberId: string;
  memberCMemberId: string;
  otherGroupMemberId: string;
}

async function buildFixture(): Promise<Fixture> {
  const owner = await registerUser("owner@item.example", "مالک");
  const group = await groups.createGroup(owner.userId, { name: "گروه فاکتور" });
  const groupId = group.group.id;

  async function claim(email: string, name: string): Promise<{ userId: string; memberId: string }> {
    const user = await registerUser(email, name);
    const guest = await members.addGuestMember(owner.userId, groupId, { displayName: name });
    await members.inviteMember(owner.userId, groupId, guest.id, { email });
    const token = await inviteTokenFor(email);
    const { member } = await members.acceptInvitation(user.userId, { token });
    return { userId: user.userId, memberId: member.id };
  }

  const b = await claim("b@item.example", "ب");
  const c = await claim("c@item.example", "ج");
  const outsider = await registerUser("outsider@item.example", "غریبه");
  const other = await groups.createGroup(owner.userId, { name: "گروه دیگر" });

  return {
    groupId,
    ownerId: owner.userId,
    memberBId: b.userId,
    memberCId: c.userId,
    outsiderId: outsider.userId,
    ownerMemberId: group.member.id,
    memberBMemberId: b.memberId,
    memberCMemberId: c.memberId,
    otherGroupMemberId: other.member.id,
  };
}

type ExpenseInput = import("@/modules/expenses/service").ExpenseInput;

/** The §4.3 / api-spec example as a service input. Role A = owner member
 *  (eats the salad, pays the full computed total), B and C share the rest. */
function goldenInput(f: Fixture, overrides: Partial<ExpenseInput> = {}): ExpenseInput {
  const A = f.ownerMemberId;
  const B = f.memberBMemberId;
  const C = f.memberCMemberId;
  return {
    description: "شام",
    totalAmount: 0n,
    expenseDate: "2026-11-16",
    categoryId: null,
    note: null,
    splitMethod: "ITEMIZED",
    payers: [{ memberId: A, amount: 574040n }],
    participants: [],
    items: [
      {
        name: "پیتزا",
        lineTotal: 300000n,
        quantity: 1,
        assignments: [
          { memberId: A, weight: 1n },
          { memberId: B, weight: 1n },
          { memberId: C, weight: 1n },
        ],
      },
      { name: "سالاد", lineTotal: 150000n, quantity: 1, assignments: [{ memberId: A, weight: 1n }] },
      {
        name: "نوشیدنی",
        lineTotal: 90000n,
        quantity: 1,
        assignments: [
          { memberId: B, weight: 1n },
          { memberId: C, weight: 1n },
        ],
      },
    ],
    adjustments: [
      { type: "DISCOUNT", mode: "PERCENT", valuePermille: 100n, splitType: "PROPORTIONAL" },
      { type: "SERVICE", mode: "PERCENT", valuePermille: 50n, splitType: "PROPORTIONAL" },
      { type: "TAX", mode: "PERCENT", valuePermille: 90n, splitType: "PROPORTIONAL" },
      { type: "TIP", mode: "FIXED", valueAmount: 20000n, splitType: "EQUAL" },
    ],
    ...overrides,
  };
}

/** Expected §4.3 finals for this fixture. The bases are order-free
 *  (256,500 for A; 148,770 for B and C); only the EQUAL tip depends on
 *  member_id order: the two smallest ids get 6,667, the largest 6,666. */
function expectedGoldenFinals(f: Fixture): Map<string, number> {
  const sorted = [f.ownerMemberId, f.memberBMemberId, f.memberCMemberId].sort();
  const tip = new Map<string, number>(sorted.map((id, i) => [id, i < 2 ? 6667 : 6666]));
  return new Map<string, number>([
    [f.ownerMemberId, 256500 + (tip.get(f.ownerMemberId) as number)],
    [f.memberBMemberId, 148770 + (tip.get(f.memberBMemberId) as number)],
    [f.memberCMemberId, 148770 + (tip.get(f.memberCMemberId) as number)],
  ]);
}

let keyCounter = 0;
function writeCtx(): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `item-key-${keyCounter}`,
    requestHash: idempotency.hashRequest("POST", "/test", { n: keyCounter }),
  };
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

/** Counts rows of a FORCE-RLS table as the fixture owner (RLS binds even
 *  the table owner, so the app.user_id context must be set). */
async function countAsOwner(
  table: "expenses" | "expense_items" | "expense_adjustments",
): Promise<number> {
  const client = await testPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [f.ownerId]);
    const { rows } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
    await client.query("ROLLBACK");
    return rows[0].n;
  } finally {
    client.release();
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

describe("golden §4.3 expense end-to-end", () => {
  it("creates with the server-computed total and the exact finals", async () => {
    const { status, body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      goldenInput(f),
      writeCtx(),
    );
    expect(status).toBe(201);
    expect(body.total_amount).toBe(574040);
    const expected = expectedGoldenFinals(f);
    expect(body.splits).toHaveLength(3);
    for (const split of body.splits) {
      expect(split.share_amount).toBe(expected.get(split.member_id));
    }
    expect(body.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(574040);
  });

  it("detail returns the full breakdown: items, per-item shares, computed adjustments", async () => {
    const { body } = await expenses.createExpense(f.ownerId, f.groupId, goldenInput(f), writeCtx());
    const detail = await expenses.getExpense(f.memberBId, f.groupId, body.id);

    expect(detail.items).toHaveLength(3);
    const [pizza, salad, drink] = detail.items!;
    expect(pizza.line_total).toBe(300000);
    expect(pizza.shares.map((s) => s.share_amount).sort((a, b) => a - b)).toEqual([
      100000, 100000, 100000,
    ]);
    expect(salad.shares).toEqual([{ member_id: f.ownerMemberId, share_amount: 150000 }]);
    expect(drink.shares.map((s) => s.share_amount).sort((a, b) => a - b)).toEqual([45000, 45000]);
    expect(pizza.assignments).toHaveLength(3);

    expect(detail.adjustments!.map((a) => [a.type, a.computed_amount])).toEqual([
      ["DISCOUNT", 54000],
      ["SERVICE", 24300],
      ["TAX", 43740],
      ["TIP", 20000],
    ]);
    const discount = detail.adjustments![0];
    expect(discount.mode).toBe("PERCENT");
    expect(discount.value_permille).toBe(100);
    expect(discount.value).toBeNull();
    const tip = detail.adjustments![3];
    expect(tip.mode).toBe("FIXED");
    expect(tip.value).toBe(20000);
    expect(tip.value_permille).toBeNull();
  });

  it("the CREATE version snapshot carries items + adjustments", async () => {
    const { body } = await expenses.createExpense(f.ownerId, f.groupId, goldenInput(f), writeCtx());
    const versions = await expenses.listExpenseVersions(f.ownerId, f.groupId, body.id);
    expect(versions).toHaveLength(1);
    const snapshot = versions[0].snapshot;
    expect(snapshot.total_amount).toBe("574040");
    expect(snapshot.items).toHaveLength(3);
    expect(snapshot.items![0].line_total).toBe("300000");
    expect(snapshot.adjustments).toHaveLength(4);
    expect(snapshot.adjustments!.find((a) => a.type === "DISCOUNT")?.computed_amount).toBe("54000");
  });

  it("balances reflect the itemized expense and Σ stays 0", async () => {
    await expenses.createExpense(f.ownerId, f.groupId, goldenInput(f), writeCtx());
    const result = await balances.getGroupBalances(f.ownerId, f.groupId);
    const expected = expectedGoldenFinals(f);
    const byMember = new Map(result.balances.map((b) => [b.member_id, b.balance]));
    expect(byMember.get(f.ownerMemberId)).toBe(574040 - (expected.get(f.ownerMemberId) as number));
    expect(byMember.get(f.memberBMemberId)).toBe(-(expected.get(f.memberBMemberId) as number));
    expect(byMember.get(f.memberCMemberId)).toBe(-(expected.get(f.memberCMemberId) as number));
    expect(result.total).toBe(0);
  });

  it("a matching client-sent total is accepted; the expense is idempotent", async () => {
    const ctx = writeCtx();
    const first = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      goldenInput(f, { totalAmount: 574040n }),
      ctx,
    );
    expect(first.status).toBe(201);
    const replay = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      goldenInput(f, { totalAmount: 574040n }),
      ctx,
    );
    expect(replay.body.id).toBe(first.body.id);
    expect(await countAsOwner("expenses")).toBe(1);
  });
});

describe("preview + edit", () => {
  it("preview computes the breakdown and persists nothing", async () => {
    const preview = await expenses.previewExpense(f.ownerId, f.groupId, goldenInput(f));
    expect(preview.total_amount).toBe(574040);
    expect(preview.itemized?.subtotal).toBe(540000);
    expect(preview.itemized?.net).toBe(486000);
    expect(preview.itemized?.adjustments.map((a) => a.computed_amount)).toEqual([
      54000, 24300, 43740, 20000,
    ]);
    expect(await countAsOwner("expenses")).toBe(0);
    expect(await countAsOwner("expense_items")).toBe(0);
    expect(await countAsOwner("expense_adjustments")).toBe(0);
  });

  it("preview tolerates a placeholder payer amount (the total is server-computed)", async () => {
    // Regression (Phase 10 E2E, T10.3): the UI previews an itemized
    // expense with a placeholder payer amount to LEARN the computed
    // total, so preview must not enforce Σ payers = total. Create still
    // does (see "payer sum ≠ computed total → 422" above).
    const input = goldenInput(f, {
      payers: [{ memberId: f.ownerMemberId, amount: 1n }],
    });
    const preview = await expenses.previewExpense(f.ownerId, f.groupId, input);
    expect(preview.total_amount).toBe(574040);
    expect(await countAsOwner("expenses")).toBe(0);
  });

  it("editing an item amount recomputes the finals and bumps the version", async () => {
    const { body } = await expenses.createExpense(f.ownerId, f.groupId, goldenInput(f), writeCtx());
    const edited = goldenInput(f, {
      payers: [{ memberId: f.ownerMemberId, amount: 635600n }],
      items: goldenInput(f).items!.map((item, i) =>
        i === 0 ? { ...item, lineTotal: 360000n } : item,
      ),
    });
    const { status, body: updated } = await expenses.updateExpense(
      f.ownerId,
      f.groupId,
      body.id,
      { ...edited, expectedVersion: 1 },
      writeCtx(),
    );
    expect(status).toBe(200);
    expect(updated.current_version).toBe(2);
    expect(updated.total_amount).toBe(635600);
    expect(updated.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(635600);

    const versions = await expenses.listExpenseVersions(f.ownerId, f.groupId, body.id);
    expect(versions).toHaveLength(2);
    expect(versions[1].change_type).toBe("UPDATE");
    expect(versions[1].snapshot.total_amount).toBe("635600");
    expect(versions[1].snapshot.items![0].line_total).toBe("360000");

    const detail = await expenses.getExpense(f.ownerId, f.groupId, body.id);
    expect(detail.items![0].line_total).toBe(360000);
    expect(detail.items![0].shares.map((s) => s.share_amount)).toEqual([120000, 120000, 120000]);
  });
});

describe("validation surface", () => {
  it("101 items → 422 LIMIT_EXCEEDED (clarify C4)", async () => {
    const items = Array.from({ length: 101 }, (_, i) => ({
      name: `آیتم ${i}`,
      lineTotal: 100n,
      quantity: 1,
      assignments: [{ memberId: f.ownerMemberId, weight: 1n }],
    }));
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        goldenInput(f, { items, payers: [{ memberId: f.ownerMemberId, amount: 10100n }] }),
        writeCtx(),
      ),
      "LIMIT_EXCEEDED",
      422,
    );
  });

  it("duplicate DISCOUNT → 422 DUPLICATE_ADJUSTMENT (clarify C5)", async () => {
    const adjustments = [
      { type: "DISCOUNT", mode: "PERCENT", valuePermille: 100n, splitType: "PROPORTIONAL" },
      { type: "DISCOUNT", mode: "FIXED", valueAmount: 1000n, splitType: "EQUAL" },
    ] as ExpenseInput["adjustments"];
    await expectApiError(
      expenses.createExpense(f.ownerId, f.groupId, goldenInput(f, { adjustments }), writeCtx()),
      "DUPLICATE_ADJUSTMENT",
      422,
    );
  });

  it("payer sum ≠ computed total → 422 PAYER_SUM_MISMATCH", async () => {
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        goldenInput(f, { payers: [{ memberId: f.ownerMemberId, amount: 500000n }] }),
        writeCtx(),
      ),
      "PAYER_SUM_MISMATCH",
      422,
    );
  });

  it("client-sent total ≠ computed total → 422 SUM_MISMATCH", async () => {
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        goldenInput(f, { totalAmount: 574041n }),
        writeCtx(),
      ),
      "SUM_MISMATCH",
      422,
    );
  });

  it("assignee from another group → 422 MEMBER_NOT_IN_GROUP", async () => {
    const items = goldenInput(f).items!.map((item, i) =>
      i === 0
        ? { ...item, assignments: [{ memberId: f.otherGroupMemberId, weight: 1n }] }
        : item,
    );
    await expectApiError(
      expenses.createExpense(f.ownerId, f.groupId, goldenInput(f, { items }), writeCtx()),
      "MEMBER_NOT_IN_GROUP",
      422,
    );
  });

  it("no items → 400 VALIDATION_FAILED; non-member → 404 GROUP_NOT_FOUND", async () => {
    await expectApiError(
      expenses.createExpense(f.ownerId, f.groupId, goldenInput(f, { items: [] }), writeCtx()),
      "VALIDATION_FAILED",
      400,
    );
    await expectApiError(
      expenses.createExpense(f.outsiderId, f.groupId, goldenInput(f), writeCtx()),
      "GROUP_NOT_FOUND",
      404,
    );
  });
});

describe("deferred trigger + RLS (direct SQL)", () => {
  async function insertExpenseDirectly(
    client: import("pg").PoolClient,
    total: bigint,
    itemTotal: bigint,
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO expenses (group_id, created_by_member_id, description, total_amount,
                             split_method, expense_date, current_version, status)
       VALUES ($1, $2, 'مستقیم', $3, 'ITEMIZED', '2026-11-16', 1, 'active') RETURNING id`,
      [f.groupId, f.ownerMemberId, total.toString()],
    );
    const expenseId = rows[0].id;
    await client.query(
      "INSERT INTO expense_payers (expense_id, group_id, member_id, amount) VALUES ($1, $2, $3, $4)",
      [expenseId, f.groupId, f.ownerMemberId, total.toString()],
    );
    await client.query(
      "INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount) VALUES ($1, $2, $3, $4)",
      [expenseId, f.groupId, f.ownerMemberId, total.toString()],
    );
    await client.query(
      `INSERT INTO expense_items (expense_id, group_id, name, line_total, quantity, sort_order)
       VALUES ($1, $2, 'آیتم', $3, 1, 0)`,
      [expenseId, f.groupId, itemTotal.toString()],
    );
    return expenseId;
  }

  it("rejects at COMMIT when Σ items + adjustments ≠ total_amount", async () => {
    const client = await testPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [f.ownerId]);
      await insertExpenseDirectly(client, 10000n, 9000n);
      await expect(client.query("COMMIT")).rejects.toThrow(/Σ items \+ Σ signed adjustments/);
      await client.query("ROLLBACK").catch(() => undefined);
    } finally {
      client.release();
    }
  });

  it("accepts a consistent itemized expense written directly", async () => {
    const client = await testPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [f.ownerId]);
      await insertExpenseDirectly(client, 10000n, 10000n);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    expect(await countAsOwner("expenses")).toBe(1);
    expect(await countAsOwner("expense_items")).toBe(1);
  });

  it("RLS: the app role sees item rows only with a member's context", async () => {
    const { body } = await expenses.createExpense(f.ownerId, f.groupId, goldenInput(f), writeCtx());
    expect(body.id).toBeTruthy();
    const appPool = new Pool({ connectionString: APP_TEST_DATABASE_URL });
    try {
      const asOutsider = await appPool.connect();
      try {
        await asOutsider.query("BEGIN");
        await asOutsider.query("SELECT set_config('app.user_id', $1, true)", [f.outsiderId]);
        const { rows } = await asOutsider.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM expense_items",
        );
        expect(rows[0].n).toBe(0);
        await asOutsider.query("ROLLBACK");
      } finally {
        asOutsider.release();
      }
      const asMember = await appPool.connect();
      try {
        await asMember.query("BEGIN");
        await asMember.query("SELECT set_config('app.user_id', $1, true)", [f.memberBId]);
        const { rows } = await asMember.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM expense_items",
        );
        expect(rows[0].n).toBe(3);
        await asMember.query("ROLLBACK");
      } finally {
        asMember.release();
      }
    } finally {
      await appPool.end();
    }
  });
});
