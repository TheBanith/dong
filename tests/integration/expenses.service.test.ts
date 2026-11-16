import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 3 integration tests against the REAL local PostgreSQL (dong_test) —
 * test-plan §۴: the expense lifecycle (create → detail → preview → edit →
 * soft delete → versions), every simple split method end-to-end,
 * idempotency (ADR-008), optimistic locking, the deferred constraint
 * triggers via direct SQL (ADR-006), cross-group isolation, RLS on the
 * FORCE-RLS financial tables, and rollback cleanliness.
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
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type Categories = typeof import("@/modules/groups/categories");
type MemberService = typeof import("@/modules/members/service");
type ExpenseService = typeof import("@/modules/expenses/service");
type Idempotency = typeof import("@/modules/expenses/idempotency");
type Validation = typeof import("@/modules/expenses/validation");
type DbModule = typeof import("@/db");

let auth: AuthService;
let groups: GroupService;
let categoriesSvc: Categories;
let members: MemberService;
let expenses: ExpenseService;
let idempotency: Idempotency;
let validation: Validation;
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
  adminId: string;
  memberId: string;
  outsiderId: string;
  ownerMemberId: string;
  adminMemberId: string;
  memberMemberId: string;
  guestMemberId: string;
  categoryId: string;
  otherCategoryId: string;
}

/** Group with OWNER + ADMIN + MEMBER (registered, via invite→claim), one
 *  pure GUEST, and a second group (for cross-group isolation checks). */
async function buildFixture(): Promise<Fixture> {
  const owner = await registerUser("owner@exp.example", "مالک");
  const group = await groups.createGroup(owner.userId, { name: "گروه هزینه" });
  const groupId = group.group.id;

  async function claim(email: string, name: string): Promise<{ userId: string; memberId: string }> {
    const user = await registerUser(email, name);
    const guest = await members.addGuestMember(owner.userId, groupId, { displayName: name });
    await members.inviteMember(owner.userId, groupId, guest.id, { email });
    const token = await inviteTokenFor(email);
    const { member } = await members.acceptInvitation(user.userId, { token });
    return { userId: user.userId, memberId: member.id };
  }

  const admin = await claim("admin@exp.example", "مدیر");
  await members.changeMemberRole(owner.userId, groupId, admin.memberId, { role: "ADMIN" });
  const member = await claim("member@exp.example", "عضو");
  const outsider = await registerUser("outsider@exp.example", "غریبه");
  const guest = await members.addGuestMember(owner.userId, groupId, { displayName: "مهمان" });

  const cats = await categoriesSvc.listCategories(owner.userId, groupId);
  const other = await groups.createGroup(owner.userId, { name: "گروه دیگر" });
  const otherCats = await categoriesSvc.listCategories(owner.userId, other.group.id);

  return {
    groupId,
    ownerId: owner.userId,
    adminId: admin.userId,
    memberId: member.userId,
    outsiderId: outsider.userId,
    ownerMemberId: group.member.id,
    adminMemberId: admin.memberId,
    memberMemberId: member.memberId,
    guestMemberId: guest.id,
    categoryId: cats[0].id,
    otherCategoryId: otherCats[0].id,
  };
}

type ExpenseInput = import("@/modules/expenses/service").ExpenseInput;

function equalInput(
  f: Fixture,
  total: bigint,
  overrides: Partial<ExpenseInput> = {},
): ExpenseInput {
  return {
    description: "شام گروهی",
    totalAmount: total,
    expenseDate: "2026-11-16",
    categoryId: f.categoryId,
    note: null,
    splitMethod: "EQUAL",
    payers: [{ memberId: f.ownerMemberId, amount: total }],
    participants: [
      { memberId: f.ownerMemberId },
      { memberId: f.adminMemberId },
      { memberId: f.memberMemberId },
    ],
    ...overrides,
  };
}

let keyCounter = 0;
function writeCtx(): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `test-key-${keyCounter}`,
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

/** Counts rows of a FORCE-RLS financial table as the fixture owner (RLS
 *  binds even the table owner, so the app.user_id context must be set —
 *  without it every count would silently read 0). */
async function countAsOwner(table: "expenses" | "expense_versions"): Promise<number> {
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

async function expenseRowCount(): Promise<number> {
  return countAsOwner("expenses");
}

let f: Fixture;

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  categoriesSvc = await import("@/modules/groups/categories");
  members = await import("@/modules/members/service");
  expenses = await import("@/modules/expenses/service");
  idempotency = await import("@/modules/expenses/idempotency");
  validation = await import("@/modules/expenses/validation");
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

describe("create + detail", () => {
  it("EQUAL 100,000 among 3: sums are exact, extra Toman to the smallest member_id", async () => {
    const { status, body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 100000n),
      writeCtx(),
    );
    expect(status).toBe(201);
    expect(body.total_amount).toBe(100000);
    expect(body.current_version).toBe(1);
    expect(body.status).toBe("active");
    const splitSum = body.splits.reduce((a, s) => a + s.share_amount, 0);
    expect(splitSum).toBe(100000);
    const amounts = body.splits.map((s) => s.share_amount).sort((a, b) => a - b);
    expect(amounts).toEqual([33333, 33333, 33334]);
    const smallestMemberId = [f.ownerMemberId, f.adminMemberId, f.memberMemberId].sort()[0];
    expect(body.splits.find((s) => s.member_id === smallestMemberId)?.share_amount).toBe(33334);
    expect(body.payers).toEqual([{ member_id: f.ownerMemberId, amount: 100000 }]);

    const detail = await expenses.getExpense(f.memberId, f.groupId, body.id);
    expect(detail.splits).toEqual(body.splits);

    // Version v1 (CREATE) with the full content, and an audit row.
    const versions = await expenses.listExpenseVersions(f.ownerId, f.groupId, body.id);
    expect(versions).toHaveLength(1);
    expect(versions[0].change_type).toBe("CREATE");
    expect(versions[0].snapshot.total_amount).toBe("100000");
    expect(versions[0].snapshot.splits).toHaveLength(3);
    const { rows: audit } = await testPool.query(
      "SELECT * FROM audit_events WHERE event_type = 'EXPENSE_CREATED' AND entity_id = $1",
      [body.id],
    );
    expect(audit).toHaveLength(1);
  });

  it("multi-payer expense persists every payer", async () => {
    const input = equalInput(f, 100000n, {
      payers: [
        { memberId: f.ownerMemberId, amount: 60000n },
        { memberId: f.memberMemberId, amount: 40000n },
      ],
    });
    const { body } = await expenses.createExpense(f.memberId, f.groupId, input, writeCtx());
    // Payers come back ordered by member_id (UUID order is arbitrary).
    const expected = [
      { member_id: f.memberMemberId, amount: 40000 },
      { member_id: f.ownerMemberId, amount: 60000 },
    ].sort((a, b) => (a.member_id < b.member_id ? -1 : 1));
    expect(body.payers).toEqual(expected);
  });

  it("a guest member can be a participant and a payer", async () => {
    const input = equalInput(f, 9000n, {
      payers: [{ memberId: f.guestMemberId, amount: 9000n }],
      participants: [{ memberId: f.guestMemberId }, { memberId: f.ownerMemberId }],
    });
    const { status, body } = await expenses.createExpense(f.ownerId, f.groupId, input, writeCtx());
    expect(status).toBe(201);
    expect(body.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(9000);
  });

  it("SHARES / PERCENT / EXACT work end-to-end", async () => {
    const shares = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n, {
        splitMethod: "SHARES",
        participants: [
          { memberId: f.ownerMemberId, weight: 1n },
          { memberId: f.memberMemberId, weight: 3n },
        ],
      }),
      writeCtx(),
    );
    expect(
      Object.fromEntries(shares.body.splits.map((s) => [s.member_id, s.share_amount])),
    ).toEqual({
      [f.ownerMemberId]: 250,
      [f.memberMemberId]: 750,
    });

    const percent = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 10000n, {
        splitMethod: "PERCENT",
        participants: [
          { memberId: f.ownerMemberId, percent: 50 },
          { memberId: f.adminMemberId, percent: 30 },
          { memberId: f.memberMemberId, percent: 20 },
        ],
      }),
      writeCtx(),
    );
    expect(percent.body.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(10000);

    const exact = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n, {
        splitMethod: "EXACT",
        participants: [
          { memberId: f.ownerMemberId, amount: 400n },
          { memberId: f.memberMemberId, amount: 600n },
        ],
      }),
      writeCtx(),
    );
    expect(exact.body.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(1000);
  });

  it("EXACT amounts that do not sum to the total → 422 SUM_MISMATCH, nothing persisted", async () => {
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        equalInput(f, 1000n, {
          splitMethod: "EXACT",
          participants: [
            { memberId: f.ownerMemberId, amount: 400n },
            { memberId: f.memberMemberId, amount: 500n },
          ],
        }),
        writeCtx(),
      ),
      "SUM_MISMATCH",
      422,
    );
    expect(await expenseRowCount()).toBe(0);
  });

  it("payer sum mismatch → 422 PAYER_SUM_MISMATCH, nothing persisted", async () => {
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        equalInput(f, 1000n, { payers: [{ memberId: f.ownerMemberId, amount: 999n }] }),
        writeCtx(),
      ),
      "PAYER_SUM_MISMATCH",
      422,
    );
    expect(await expenseRowCount()).toBe(0);
    expect(await countAsOwner("expense_versions")).toBe(0);
  });

  it("a total above the cap → 422 AMOUNT_NOT_ALLOWED", async () => {
    const tooBig = 100_000_001n;
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        equalInput(f, tooBig, { payers: [{ memberId: f.ownerMemberId, amount: tooBig }] }),
        writeCtx(),
      ),
      "AMOUNT_NOT_ALLOWED",
      422,
    );
  });

  it("a participant from another group → 422 MEMBER_NOT_IN_GROUP", async () => {
    // The owner's member row in the SECOND group: a real member, but of
    // another group — composite scoping must reject it here.
    const { rows } = await testPool.query<{ id: string }>(
      "SELECT id FROM group_members WHERE group_id <> $1 AND user_id = $2 LIMIT 1",
      [f.groupId, f.ownerId],
    );
    expect(rows).toHaveLength(1);
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        equalInput(f, 1000n, { participants: [{ memberId: rows[0].id }] }),
        writeCtx(),
      ),
      "MEMBER_NOT_IN_GROUP",
      422,
    );
  });

  it("an INACTIVE participant → 422 MEMBER_INACTIVE", async () => {
    await members.deactivateMember(f.ownerId, f.groupId, f.memberMemberId);
    await expectApiError(
      expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 1000n), writeCtx()),
      "MEMBER_INACTIVE",
      422,
    );
  });

  it("a category from another group → 404 CATEGORY_NOT_FOUND; archived → 422", async () => {
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        equalInput(f, 1000n, { categoryId: f.otherCategoryId }),
        writeCtx(),
      ),
      "CATEGORY_NOT_FOUND",
      404,
    );
    await categoriesSvc.archiveCategory(f.ownerId, f.groupId, f.categoryId);
    await expectApiError(
      expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 1000n), writeCtx()),
      "CATEGORY_ARCHIVED",
      422,
    );
  });

  it("expense_date more than +1 day in the future (Asia/Tehran) is rejected; +1 day is allowed", async () => {
    const clock = new FixedClock(new Date("2026-11-16T12:00:00Z")); // 15:30 Tehran, 2026-11-16
    const today = validation.tehranToday(clock);
    expect(today).toBe("2026-11-16");
    const ctx = { ...writeCtx(), clock };
    const ok = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n, { expenseDate: validation.addDays(today, 1) }),
      ctx,
    );
    expect(ok.status).toBe(201);
    await expectApiError(
      expenses.createExpense(
        f.ownerId,
        f.groupId,
        equalInput(f, 1000n, { expenseDate: validation.addDays(today, 2) }),
        { ...writeCtx(), clock },
      ),
      "VALIDATION_FAILED",
      400,
    );
  });

  it("a non-member cannot create or read expenses → 404 GROUP_NOT_FOUND", async () => {
    await expectApiError(
      expenses.createExpense(f.outsiderId, f.groupId, equalInput(f, 1000n), writeCtx()),
      "GROUP_NOT_FOUND",
      404,
    );
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n),
      writeCtx(),
    );
    await expectApiError(
      expenses.getExpense(f.outsiderId, f.groupId, body.id),
      "GROUP_NOT_FOUND",
      404,
    );
  });
});

describe("preview", () => {
  it("computes splits and persists nothing", async () => {
    const preview = await expenses.previewExpense(f.ownerId, f.groupId, equalInput(f, 100000n));
    expect(preview.total_amount).toBe(100000);
    expect(preview.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(100000);
    expect(await expenseRowCount()).toBe(0);
    expect(await countAsOwner("expense_versions")).toBe(0);
  });
});

describe("idempotency (ADR-008)", () => {
  it("replaying the same key + request returns the same expense; one row only", async () => {
    const ctx = writeCtx();
    const first = await expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 5000n), ctx);
    const replay = await expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 5000n), ctx);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    expect(await expenseRowCount()).toBe(1);
  });

  it("the same key with a different request → 409 IDEMPOTENCY_KEY_REUSED", async () => {
    const ctx = writeCtx();
    await expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 5000n), ctx);
    await expectApiError(
      expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 6000n), {
        idempotencyKey: ctx.idempotencyKey,
        requestHash: idempotency.hashRequest("POST", "/test", { different: true }),
      }),
      "IDEMPOTENCY_KEY_REUSED",
      409,
    );
    expect(await expenseRowCount()).toBe(1);
  });
});

describe("edit + optimistic locking", () => {
  it("edit recomputes splits, bumps the version and appends an UPDATE version row", async () => {
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n),
      writeCtx(),
    );
    const edited = await expenses.updateExpense(
      f.ownerId,
      f.groupId,
      body.id,
      { ...equalInput(f, 2000n, { description: "ویرایش‌شده" }), expectedVersion: 1 },
      writeCtx(),
    );
    expect(edited.body.current_version).toBe(2);
    expect(edited.body.description).toBe("ویرایش‌شده");
    expect(edited.body.splits.reduce((a, s) => a + s.share_amount, 0)).toBe(2000);
    const versions = await expenses.listExpenseVersions(f.ownerId, f.groupId, body.id);
    expect(versions.map((v) => v.change_type)).toEqual(["CREATE", "UPDATE"]);
    expect(versions[1].snapshot.total_amount).toBe("2000");
  });

  it("two edits with the same expected_version: first wins, second → 409 VERSION_CONFLICT", async () => {
    const { body } = await expenses.createExpense(
      f.memberId,
      f.groupId,
      equalInput(f, 1000n),
      writeCtx(),
    );
    await expenses.updateExpense(
      f.memberId,
      f.groupId,
      body.id,
      { ...equalInput(f, 1500n), expectedVersion: 1 },
      writeCtx(),
    );
    await expectApiError(
      expenses.updateExpense(
        f.ownerId,
        f.groupId,
        body.id,
        { ...equalInput(f, 1800n), expectedVersion: 1 },
        writeCtx(),
      ),
      "VERSION_CONFLICT",
      409,
    );
    const detail = await expenses.getExpense(f.ownerId, f.groupId, body.id);
    expect(detail.total_amount).toBe(1500);
    expect(detail.current_version).toBe(2);
  });

  it("a plain member cannot edit another member's expense; an admin can", async () => {
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n),
      writeCtx(),
    );
    await expectApiError(
      expenses.updateExpense(
        f.memberId,
        f.groupId,
        body.id,
        { ...equalInput(f, 1500n), expectedVersion: 1 },
        writeCtx(),
      ),
      "FORBIDDEN",
      403,
    );
    const byAdmin = await expenses.updateExpense(
      f.adminId,
      f.groupId,
      body.id,
      { ...equalInput(f, 1500n), expectedVersion: 1 },
      writeCtx(),
    );
    expect(byAdmin.body.total_amount).toBe(1500);
  });
});

describe("soft delete", () => {
  it("hides the expense from lists, keeps the version history, appends a DELETE row", async () => {
    const { body } = await expenses.createExpense(
      f.memberId,
      f.groupId,
      equalInput(f, 3000n),
      writeCtx(),
    );
    const del = await expenses.deleteExpense(f.memberId, f.groupId, body.id, writeCtx());
    expect(del.body).toEqual({ ok: true });

    const list = await expenses.listExpenses(f.ownerId, f.groupId);
    expect(list.expenses.map((e) => e.id)).not.toContain(body.id);

    // The creator can still see it (marked deleted).
    const detail = await expenses.getExpense(f.memberId, f.groupId, body.id);
    expect(detail.status).toBe("deleted");

    const versions = await expenses.listExpenseVersions(f.memberId, f.groupId, body.id);
    expect(versions.map((v) => v.change_type)).toEqual(["CREATE", "DELETE"]);

    // Deleting again → 404.
    await expectApiError(
      expenses.deleteExpense(f.memberId, f.groupId, body.id, writeCtx()),
      "EXPENSE_NOT_FOUND",
      404,
    );
  });

  it("a deleted expense's detail is 404 for a plain member who did not create it", async () => {
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 3000n),
      writeCtx(),
    );
    await expenses.deleteExpense(f.ownerId, f.groupId, body.id, writeCtx());
    await expectApiError(
      expenses.getExpense(f.memberId, f.groupId, body.id),
      "EXPENSE_NOT_FOUND",
      404,
    );
    // …while the owner (creator) and an admin still see it, marked deleted.
    expect((await expenses.getExpense(f.ownerId, f.groupId, body.id)).status).toBe("deleted");
    expect((await expenses.getExpense(f.adminId, f.groupId, body.id)).status).toBe("deleted");
  });

  it("a plain member cannot delete another member's expense", async () => {
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 3000n),
      writeCtx(),
    );
    await expectApiError(
      expenses.deleteExpense(f.memberId, f.groupId, body.id, writeCtx()),
      "FORBIDDEN",
      403,
    );
  });

  it("include_deleted requires Admin+", async () => {
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 3000n),
      writeCtx(),
    );
    await expenses.deleteExpense(f.ownerId, f.groupId, body.id, writeCtx());
    await expectApiError(
      expenses.listExpenses(f.memberId, f.groupId, { includeDeleted: true }),
      "FORBIDDEN_ROLE",
      403,
    );
    const adminList = await expenses.listExpenses(f.adminId, f.groupId, { includeDeleted: true });
    expect(adminList.expenses.map((e) => e.id)).toContain(body.id);
  });
});

describe("list filters + pagination", () => {
  it("filters by category and member, and paginates with a cursor", async () => {
    const cats = await categoriesSvc.listCategories(f.ownerId, f.groupId);
    const secondCategory = cats[1].id;
    await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n, { expenseDate: "2026-11-10" }),
      writeCtx(),
    );
    await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 2000n, { expenseDate: "2026-11-12", categoryId: secondCategory }),
      writeCtx(),
    );
    await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 3000n, {
        expenseDate: "2026-11-14",
        participants: [{ memberId: f.ownerMemberId }],
        payers: [{ memberId: f.ownerMemberId, amount: 3000n }],
      }),
      writeCtx(),
    );

    const byCategory = await expenses.listExpenses(f.ownerId, f.groupId, {
      categoryId: secondCategory,
    });
    expect(byCategory.expenses).toHaveLength(1);
    expect(byCategory.expenses[0].total_amount).toBe(2000);

    const byMember = await expenses.listExpenses(f.ownerId, f.groupId, {
      memberId: f.memberMemberId,
    });
    expect(byMember.expenses).toHaveLength(2);

    const byDate = await expenses.listExpenses(f.ownerId, f.groupId, {
      from: "2026-11-11",
      to: "2026-11-13",
    });
    expect(byDate.expenses).toHaveLength(1);

    const page1 = await expenses.listExpenses(f.ownerId, f.groupId, { limit: 2 });
    expect(page1.expenses).toHaveLength(2);
    expect(page1.next_cursor).not.toBeNull();
    const page2 = await expenses.listExpenses(f.ownerId, f.groupId, {
      limit: 2,
      cursor: page1.next_cursor ?? undefined,
    });
    expect(page2.expenses).toHaveLength(1);
    expect(page2.next_cursor).toBeNull();
    const allIds = [...page1.expenses, ...page2.expenses].map((e) => e.id);
    expect(new Set(allIds).size).toBe(3);
  });
});

describe("database constraints (direct SQL, ADR-006)", () => {
  /** Inserts one expense + children directly, as the owner role with the
   *  RLS context set (FORCE RLS binds the owner too). Resolves on commit,
   *  rejects when a deferred constraint trigger fires. */
  async function directInsert(opts: {
    total: bigint;
    payerAmounts: bigint[];
    splitAmounts: bigint[];
    payerMemberId?: string;
  }): Promise<void> {
    const client = await testPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [f.ownerId]);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO expenses (group_id, created_by_member_id, description, total_amount, split_method, expense_date)
         VALUES ($1, $2, 'مستقیم', $3, 'EQUAL', '2026-11-16') RETURNING id`,
        [f.groupId, f.ownerMemberId, opts.total.toString()],
      );
      const expenseId = rows[0].id;
      for (const amount of opts.payerAmounts) {
        await client.query(
          "INSERT INTO expense_payers (expense_id, group_id, member_id, amount) VALUES ($1, $2, $3, $4)",
          [expenseId, f.groupId, opts.payerMemberId ?? f.ownerMemberId, amount.toString()],
        );
      }
      const splitMembers = [f.ownerMemberId, f.adminMemberId, f.memberMemberId];
      for (let i = 0; i < opts.splitAmounts.length; i++) {
        await client.query(
          "INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount) VALUES ($1, $2, $3, $4)",
          [expenseId, f.groupId, splitMembers[i], opts.splitAmounts[i].toString()],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  it("a valid direct insert commits (control case)", async () => {
    await directInsert({ total: 900n, payerAmounts: [900n], splitAmounts: [300n, 300n, 300n] });
    expect(await expenseRowCount()).toBe(1);
  });

  it("Σ payers ≠ total is rejected at COMMIT by the deferred trigger", async () => {
    await expect(
      directInsert({ total: 900n, payerAmounts: [800n], splitAmounts: [300n, 300n, 300n] }),
    ).rejects.toThrow(/expense_payers_sum_chk|Σ payers/);
    expect(await expenseRowCount()).toBe(0);
  });

  it("Σ splits ≠ total is rejected at COMMIT by the deferred trigger", async () => {
    await expect(
      directInsert({ total: 900n, payerAmounts: [900n], splitAmounts: [300n, 300n, 200n] }),
    ).rejects.toThrow(/expense_splits_sum_chk|Σ splits/);
    expect(await expenseRowCount()).toBe(0);
  });

  it("an expense with no payers at all is rejected at COMMIT", async () => {
    await expect(
      directInsert({ total: 900n, payerAmounts: [], splitAmounts: [900n] }),
    ).rejects.toThrow(/expense_payers_sum_chk|Σ payers/);
    expect(await expenseRowCount()).toBe(0);
  });

  it("a payer from another group violates the composite FK", async () => {
    // The owner's member row of the SECOND group used inside the first group.
    const { rows } = await testPool.query<{ id: string }>(
      "SELECT id FROM group_members WHERE group_id <> $1 AND user_id = $2 LIMIT 1",
      [f.groupId, f.ownerId],
    );
    expect(rows).toHaveLength(1);
    await expect(
      directInsert({
        total: 900n,
        payerAmounts: [900n],
        splitAmounts: [900n],
        payerMemberId: rows[0].id,
      }),
    ).rejects.toThrow(/expense_payers_member_group_fk|foreign key/i);
    expect(await expenseRowCount()).toBe(0);
  });

  it("the app role cannot physically delete an expense or a version row", async () => {
    const { body } = await expenses.createExpense(
      f.ownerId,
      f.groupId,
      equalInput(f, 1000n),
      writeCtx(),
    );
    const appPool = new Pool({ connectionString: APP_TEST_DATABASE_URL });
    try {
      await expect(appPool.query("DELETE FROM expenses WHERE id = $1", [body.id])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        appPool.query("DELETE FROM expense_versions WHERE expense_id = $1", [body.id]),
      ).rejects.toThrow(/permission denied/i);
    } finally {
      await appPool.end();
    }
  });

  it("RLS: through the app role a member sees only their groups' expenses; an outsider sees none", async () => {
    await expenses.createExpense(f.ownerId, f.groupId, equalInput(f, 1000n), writeCtx());
    const appPool = new Pool({ connectionString: APP_TEST_DATABASE_URL });
    try {
      const asMember = await appPool.connect();
      try {
        await asMember.query("BEGIN");
        await asMember.query("SELECT set_config('app.user_id', $1, true)", [f.memberId]);
        const { rows } = await asMember.query("SELECT id FROM expenses");
        expect(rows).toHaveLength(1);
        await asMember.query("ROLLBACK");
      } finally {
        asMember.release();
      }
      const asOutsider = await appPool.connect();
      try {
        await asOutsider.query("BEGIN");
        await asOutsider.query("SELECT set_config('app.user_id', $1, true)", [f.outsiderId]);
        const { rows } = await asOutsider.query("SELECT id FROM expenses");
        expect(rows).toHaveLength(0);
        await asOutsider.query("ROLLBACK");
      } finally {
        asOutsider.release();
      }
    } finally {
      await appPool.end();
    }
  });
});
