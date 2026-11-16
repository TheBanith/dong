import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 9 integration tests against the REAL local PostgreSQL (dong_test):
 * the notification fan-out (NTF-1..3) hooked into expenses, settlements
 * and the invitation claim — actor excluded, guests/inactive members
 * skipped, per-user preferences honored, email only via the outbox and
 * only where the effective email preference allows it (default: only
 * EXPENSE_CREATED) — plus transactionality (a rolled-back expense
 * notifies nobody), read-marking isolation, the preferences round-trip,
 * and the migration-0006 RLS policies exercised directly as the app role.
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
  truncateNotificationTables,
  truncateSettlementTables,
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type MemberService = typeof import("@/modules/members/service");
type ExpenseService = typeof import("@/modules/expenses/service");
type SettlementsService = typeof import("@/modules/settlements/service");
type NotificationsService = typeof import("@/modules/notifications/service");
type Idempotency = typeof import("@/modules/expenses/idempotency");
type DbModule = typeof import("@/db");

let auth: AuthService;
let groups: GroupService;
let members: MemberService;
let expenses: ExpenseService;
let settlements: SettlementsService;
let notifications: NotificationsService;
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
  aId: string;
  bId: string;
  cId: string;
  dId: string;
  aMember: string;
  bMember: string;
  cMember: string;
  dMember: string;
  guestMember: string;
}

/** Group with OWNER A + registered members B, C, D (invite→claim) + one pure guest. */
async function buildFixture(): Promise<Fixture> {
  const a = await registerUser("a@ntf.example", "الف");
  const group = await groups.createGroup(a.userId, { name: "گروه اعلان" });
  const groupId = group.group.id;

  async function claim(email: string, name: string): Promise<{ userId: string; memberId: string }> {
    const user = await registerUser(email, name);
    const guest = await members.addGuestMember(a.userId, groupId, { displayName: name });
    await members.inviteMember(a.userId, groupId, guest.id, { email });
    const token = await inviteTokenFor(email);
    const { member } = await members.acceptInvitation(user.userId, { token });
    return { userId: user.userId, memberId: member.id };
  }

  const b = await claim("b@ntf.example", "ب");
  const c = await claim("c@ntf.example", "ج");
  const d = await claim("d@ntf.example", "د");
  const guest = await members.addGuestMember(a.userId, groupId, { displayName: "مهمان" });

  return {
    groupId,
    aId: a.userId,
    bId: b.userId,
    cId: c.userId,
    dId: d.userId,
    aMember: group.member.id,
    bMember: b.memberId,
    cMember: c.memberId,
    dMember: d.memberId,
    guestMember: guest.id,
  };
}

let f: Fixture;
let keyCounter = 0;
function writeCtx(): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `ntf-key-${keyCounter}`,
    requestHash: idempotency.hashRequest("POST", "/test", { n: keyCounter }),
  };
}

type ExpenseInput = import("@/modules/expenses/service").ExpenseInput;

function equalInput(overrides: Partial<ExpenseInput> = {}): ExpenseInput {
  return {
    description: "شام گروهی",
    totalAmount: 90000n,
    expenseDate: "2026-11-16",
    categoryId: null,
    note: null,
    splitMethod: "EQUAL",
    payers: [{ memberId: f.aMember, amount: 90000n }],
    participants: [{ memberId: f.aMember }, { memberId: f.bMember }, { memberId: f.cMember }],
    ...overrides,
  };
}

async function notificationCount(userId: string, type?: string): Promise<number> {
  const { rows } = await testPool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM notifications
      WHERE user_id = $1 AND group_id = $2 AND ($3::text IS NULL OR type = $3)`,
    [userId, f.groupId, type ?? null],
  );
  return rows[0].n;
}

/** Total notification emails (subject «اعلان دنگ: …») queued for an
 *  address so far — tests assert on DELTAS around an action, because
 *  outbox ids are random UUIDs (no ordering to watermark against). */
async function notificationEmailCount(email: string): Promise<number> {
  const { rows } = await testPool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM email_outbox
      WHERE lower(to_email) = $1 AND subject LIKE 'اعلان دنگ:%'`,
    [email.toLowerCase()],
  );
  return rows[0].n;
}

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  expenses = await import("@/modules/expenses/service");
  settlements = await import("@/modules/settlements/service");
  notifications = await import("@/modules/notifications/service");
  idempotency = await import("@/modules/expenses/idempotency");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateSettlementTables();
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
  await truncateNotificationTables();
  f = await buildFixture();
  // Fixture claims already produced MEMBER_INVITED rows — start each
  // test from a clean notification slate.
  await truncateNotificationTables();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
  await appPool.end();
});

describe("expense fan-out (NTF-1/NTF-2)", () => {
  it("EXPENSE_CREATED: all active user-linked members except the actor; guests skipped; email by default", async () => {
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());

    expect(await notificationCount(f.aId)).toBe(0); // actor excluded
    expect(await notificationCount(f.bId, "EXPENSE_CREATED")).toBe(1);
    expect(await notificationCount(f.cId, "EXPENSE_CREATED")).toBe(1);
    expect(await notificationCount(f.dId, "EXPENSE_CREATED")).toBe(1);
    // The guest has no user account: total rows = exactly the 3 above.
    const { rows } = await testPool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM notifications WHERE group_id = $1",
      [f.groupId],
    );
    expect(rows[0].n).toBe(3);

    // Email default ON for EXPENSE_CREATED → one outbox row per recipient.
    expect(await notificationEmailCount("b@ntf.example")).toBe(1);
    expect(await notificationEmailCount("c@ntf.example")).toBe(1);
    expect(await notificationEmailCount("d@ntf.example")).toBe(1);
    expect(await notificationEmailCount("a@ntf.example")).toBe(0);
  });

  it("payload carries ids + summary fields and the pre-rendered summary is Persian", async () => {
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());
    const list = await notifications.listNotifications(f.bId, {});
    expect(list.unread_count).toBe(1);
    expect(list.notifications).toHaveLength(1);
    const n = list.notifications[0];
    expect(n.type).toBe("EXPENSE_CREATED");
    expect(n.payload.description).toBe("شام گروهی");
    expect(n.payload.amount).toBe("90000");
    expect(typeof n.payload.expense_id).toBe("string");
    expect(n.summary).toContain("شام گروهی");
    expect(n.summary).toContain("۹۰٬۰۰۰");
    expect(n.is_read).toBe(false);
  });

  it("inactive members are skipped", async () => {
    await members.deactivateMember(f.aId, f.groupId, f.dMember);
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());
    expect(await notificationCount(f.dId)).toBe(0);
    expect(await notificationCount(f.bId)).toBe(1);
    expect(await notificationCount(f.cId)).toBe(1);
  });

  it("in-app preference off skips the row but not the email; email master off skips only the email", async () => {
    await notifications.updateNotificationPreferences(f.bId, {
      inapp: { EXPENSE_CREATED: false },
    });
    await notifications.updateNotificationPreferences(f.cId, { email_enabled: false });
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());

    expect(await notificationCount(f.bId)).toBe(0); // in-app off
    expect(await notificationEmailCount("b@ntf.example")).toBe(1); // email still on
    expect(await notificationCount(f.cId)).toBe(1); // in-app still on
    expect(await notificationEmailCount("c@ntf.example")).toBe(0); // email master off
  });

  it("a rolled-back expense create notifies nobody (transactionality)", async () => {
    await expect(
      expenses.createExpense(
        f.aId,
        f.groupId,
        equalInput({ payers: [{ memberId: f.aMember, amount: 1n }] }), // Σ payers ≠ total
        writeCtx(),
      ),
    ).rejects.toMatchObject({ code: "PAYER_SUM_MISMATCH" });
    const { rows } = await testPool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM notifications WHERE group_id = $1",
      [f.groupId],
    );
    expect(rows[0].n).toBe(0);
    expect(await notificationEmailCount("b@ntf.example")).toBe(0);
  });

  it("EXPENSE_UPDATED / EXPENSE_DELETED fire in-app only (email defaults off)", async () => {
    const { body } = await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());
    const bEmailsAfterCreate = await notificationEmailCount("b@ntf.example");
    await expenses.updateExpense(
      f.aId,
      f.groupId,
      body.id,
      { ...equalInput({ description: "شام ویرایش‌شده", totalAmount: 60000n, payers: [{ memberId: f.aMember, amount: 60000n }] }), expectedVersion: 1 },
      writeCtx(),
    );
    await expenses.deleteExpense(f.aId, f.groupId, body.id, writeCtx());

    expect(await notificationCount(f.bId, "EXPENSE_UPDATED")).toBe(1);
    expect(await notificationCount(f.bId, "EXPENSE_DELETED")).toBe(1);
    expect(await notificationEmailCount("b@ntf.example")).toBe(bEmailsAfterCreate);
  });
});

describe("settlement + member events", () => {
  it("SETTLEMENT_CREATED and SETTLEMENT_VOIDED fan out; no email by default", async () => {
    const { body } = await settlements.createSettlement(
      f.bId,
      f.groupId,
      {
        payerMemberId: f.bMember,
        receiverMemberId: f.aMember,
        amount: 30000n,
        settledOn: "2026-11-16",
        note: null,
      },
      writeCtx(),
    );
    expect(await notificationCount(f.bId, "SETTLEMENT_CREATED")).toBe(0); // actor
    expect(await notificationCount(f.aId, "SETTLEMENT_CREATED")).toBe(1);
    expect(await notificationCount(f.cId, "SETTLEMENT_CREATED")).toBe(1);
    expect(await notificationEmailCount("a@ntf.example")).toBe(0); // email default off

    await settlements.voidSettlement(
      f.aId,
      f.groupId,
      body.id,
      { reason: "اشتباه ثبت شد" },
      writeCtx(),
    );
    expect(await notificationCount(f.bId, "SETTLEMENT_VOIDED")).toBe(1);
    expect(await notificationCount(f.cId, "SETTLEMENT_VOIDED")).toBe(1);
    expect(await notificationCount(f.aId, "SETTLEMENT_VOIDED")).toBe(0); // void actor
  });

  it("MEMBER_INVITED fires on claim for the other members, not the claimer", async () => {
    const e = await registerUser("e@ntf.example", "ه");
    const guest = await members.addGuestMember(f.aId, f.groupId, { displayName: "ه" });
    await members.inviteMember(f.aId, f.groupId, guest.id, { email: "e@ntf.example" });
    const token = await inviteTokenFor("e@ntf.example");
    await members.acceptInvitation(e.userId, { token });

    expect(await notificationCount(f.aId, "MEMBER_INVITED")).toBe(1);
    expect(await notificationCount(f.bId, "MEMBER_INVITED")).toBe(1);
    expect(await notificationCount(e.userId, "MEMBER_INVITED")).toBe(0);
    const list = await notifications.listNotifications(f.aId, {});
    expect(list.notifications[0].summary).toContain("ه");
  });
});

describe("read marking + preferences", () => {
  it("mark by ids, then all; another user cannot mark my rows", async () => {
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());

    const bList = await notifications.listNotifications(f.bId, {});
    expect(bList.unread_count).toBe(2);
    const firstId = bList.notifications[0].id;

    // C tries to mark B's notification read → nothing happens.
    expect(await notifications.markNotificationsRead(f.cId, { ids: [firstId] })).toEqual({
      updated: 0,
    });
    expect((await notifications.listNotifications(f.bId, {})).unread_count).toBe(2);

    expect(await notifications.markNotificationsRead(f.bId, { ids: [firstId] })).toEqual({
      updated: 1,
    });
    expect(await notifications.markNotificationsRead(f.bId, { all: true })).toEqual({
      updated: 1,
    });
    expect((await notifications.listNotifications(f.bId, {})).unread_count).toBe(0);
    // Already-read rows are not counted again.
    expect(await notifications.markNotificationsRead(f.bId, { all: true })).toEqual({
      updated: 0,
    });
  });

  it("preferences: defaults, partial merge, master switches", async () => {
    const defaults = await notifications.getNotificationPreferences(f.bId);
    expect(defaults.inapp_enabled).toBe(true);
    expect(defaults.email_enabled).toBe(true);
    expect(Object.values(defaults.inapp).every(Boolean)).toBe(true);
    expect(defaults.email.EXPENSE_CREATED).toBe(true);
    expect(defaults.email.SETTLEMENT_CREATED).toBe(false);
    expect(defaults.email.MEMBER_INVITED).toBe(false);

    const updated = await notifications.updateNotificationPreferences(f.bId, {
      email: { SETTLEMENT_CREATED: true },
      inapp: { EXPENSE_DELETED: false },
    });
    expect(updated.email.SETTLEMENT_CREATED).toBe(true);
    expect(updated.email.EXPENSE_CREATED).toBe(true); // untouched default survives
    expect(updated.inapp.EXPENSE_DELETED).toBe(false);
    expect(updated.inapp.EXPENSE_CREATED).toBe(true);

    const mastered = await notifications.updateNotificationPreferences(f.bId, {
      email_enabled: false,
    });
    expect(Object.values(mastered.email).every((v) => v === false)).toBe(true);
    expect(mastered.inapp.EXPENSE_CREATED).toBe(true); // in-app unaffected
  });

  it("unread badge count tracks fan-out and reads", async () => {
    expect(await notifications.getUnreadNotificationCount(f.cId)).toBe(0);
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());
    expect(await notifications.getUnreadNotificationCount(f.cId)).toBe(1);
    await notifications.markNotificationsRead(f.cId, { all: true });
    expect(await notifications.getUnreadNotificationCount(f.cId)).toBe(0);
  });
});

describe("RLS (migration 0006) as the app role", () => {
  it("a user sees only own rows, cannot update others', cannot insert for non-members", async () => {
    await expenses.createExpense(f.aId, f.groupId, equalInput(), writeCtx());
    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [f.bId]);
      const { rows: seen } = await client.query<{ user_id: string }>(
        "SELECT user_id FROM notifications",
      );
      expect(seen.length).toBe(1);
      expect(seen[0].user_id).toBe(f.bId);

      const upd = await client.query(
        "UPDATE notifications SET is_read = true WHERE user_id = $1",
        [f.cId],
      );
      expect(upd.rowCount).toBe(0);

      // Insert for a real user who is NOT a member of the group → the
      // fan-out INSERT policy rejects it (FK would happily accept).
      const outsider = await registerUser("outsider@ntf.example", "غریبه");
      await client.query("SAVEPOINT sp");
      await expect(
        client.query(
          `INSERT INTO notifications (user_id, group_id, type, payload)
           VALUES ($1, $2, 'EXPENSE_CREATED', '{}')`,
          [outsider.userId, f.groupId],
        ),
      ).rejects.toThrow(/row-level security/);
      await client.query("ROLLBACK TO SAVEPOINT sp");
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  });
});
