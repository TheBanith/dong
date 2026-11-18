import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 2 integration tests against the REAL local PostgreSQL (dong_test) —
 * test-plan §۴/§۵: permission matrix (spec §۲) across OWNER / ADMIN / MEMBER /
 * non-member / inactive member / guest, the DB-level one-owner guarantee,
 * ownership-transfer atomicity, invite → claim on the same member_id, the
 * 50-member cap, cross-group category isolation and RLS raw-query scoping.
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
  truncateGroupTables,
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type Categories = typeof import("@/modules/groups/categories");
type MemberService = typeof import("@/modules/members/service");
type DbModule = typeof import("@/db");

let auth: AuthService;
let groups: GroupService;
let categories: Categories;
let members: MemberService;
let dbModule: DbModule;

const PASSWORD = "sup3r-secret-pw";

async function registerUser(email: string, displayName: string): Promise<{ userId: string }> {
  // Router auth (DEC-2026-11-18-A): registration is immediate — no
  // email round-trip — so fixtures register through the service at once.
  const { user } = await auth.registerUser({ email, displayName, password: PASSWORD });
  return { userId: user.id };
}

interface Fixture {
  ownerId: string;
  adminId: string;
  memberId: string;
  outsiderId: string;
  groupId: string;
  ownerMemberId: string;
  adminMemberId: string;
  memberMemberId: string;
  guestMemberId: string;
}

/**
 * Builds a group with OWNER + ADMIN + MEMBER (all registered users) and one
 * GUEST, going through the real invite→claim flow for the two joined users.
 */
async function buildFixture(): Promise<Fixture> {
  const owner = await registerUser("owner@example.com", "مالک");
  const group = await groups.createGroup(owner.userId, { name: "گروه تست" });

  const guestAdmin = await members.addGuestMember(owner.userId, group.group.id, {
    displayName: "مدیر آینده",
  });
  const admin = await registerUser("admin@example.com", "مدیر آینده");
  await inviteAndAccept(
    owner.userId,
    group.group.id,
    guestAdmin.id,
    "admin@example.com",
    admin.userId,
  );
  await members.changeMemberRole(owner.userId, group.group.id, guestAdmin.id, { role: "ADMIN" });

  const guestMember = await members.addGuestMember(owner.userId, group.group.id, {
    displayName: "عضو ساده",
  });
  const plain = await registerUser("member@example.com", "عضو ساده");
  await inviteAndAccept(
    owner.userId,
    group.group.id,
    guestMember.id,
    "member@example.com",
    plain.userId,
  );

  const guest = await members.addGuestMember(owner.userId, group.group.id, {
    displayName: "مهمان بی‌حساب",
  });
  const outsider = await registerUser("outsider@example.com", "غریبه");

  return {
    ownerId: owner.userId,
    adminId: admin.userId,
    memberId: plain.userId,
    outsiderId: outsider.userId,
    groupId: group.group.id,
    ownerMemberId: group.member.id,
    adminMemberId: guestAdmin.id,
    memberMemberId: guestMember.id,
    guestMemberId: guest.id,
  };
}

async function inviteAndAccept(
  inviterId: string,
  groupId: string,
  memberId: string,
  email: string,
  accepterId: string,
): Promise<void> {
  await members.inviteMember(inviterId, groupId, memberId, { email });
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  expect(rows).toHaveLength(1);
  const raw = tokenFromOutboxBody(rows[0].text_body);
  await members.acceptInvitation(accepterId, { token: raw });
}

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  categories = await import("@/modules/groups/categories");
  members = await import("@/modules/members/service");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateGroupTables();
  await truncateAuthTables();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("group creation (GRP-1, CAT-1)", () => {
  it("creator becomes OWNER; default categories are seeded in the same transaction", async () => {
    const { userId } = await registerUser("a@example.com", "الف");
    const { group, member } = await groups.createGroup(userId, { name: "سفر" });
    expect(group.currency_code).toBe("IRR");
    expect(member.role).toBe("OWNER");
    expect(member.user_id).toBe(userId);

    const cats = await categories.listCategories(userId, group.id);
    expect(cats.map((c) => c.name)).toEqual(
      expect.arrayContaining(["غذا", "حمل‌ونقل", "اقامت", "خرید", "تفریح", "قبوض", "سایر"]),
    );
    expect(cats).toHaveLength(7);
    expect(cats.every((c) => c.is_system)).toBe(true);
  });

  it("rejects a non-IRR currency with 422 CURRENCY_NOT_SUPPORTED", async () => {
    const { userId } = await registerUser("a@example.com", "الف");
    await expect(
      groups.createGroup(userId, { name: "دلاری", currencyCode: "USD" }),
    ).rejects.toMatchObject({ code: "CURRENCY_NOT_SUPPORTED", status: 422 });
  });

  it("listGroups shows the group only to its members", async () => {
    const f = await buildFixture();
    expect((await groups.listGroups(f.ownerId)).map((g) => g.id)).toContain(f.groupId);
    expect((await groups.listGroups(f.memberId)).map((g) => g.id)).toContain(f.groupId);
    expect(await groups.listGroups(f.outsiderId)).toHaveLength(0);
  });
});

describe("permission matrix (spec §2, T2.4)", () => {
  it("non-member gets 404 GROUP_NOT_FOUND on every group-scoped read/write", async () => {
    const f = await buildFixture();
    await expect(groups.getGroup(f.outsiderId, f.groupId)).rejects.toMatchObject({
      code: "GROUP_NOT_FOUND",
      status: 404,
    });
    await expect(members.listMembers(f.outsiderId, f.groupId)).rejects.toMatchObject({
      code: "GROUP_NOT_FOUND",
    });
    await expect(categories.listCategories(f.outsiderId, f.groupId)).rejects.toMatchObject({
      code: "GROUP_NOT_FOUND",
    });
    await expect(
      members.addGuestMember(f.outsiderId, f.groupId, { displayName: "نفوذی" }),
    ).rejects.toMatchObject({ code: "GROUP_NOT_FOUND" });
  });

  it("MEMBER is denied admin actions with 403 FORBIDDEN_ROLE; ADMIN and OWNER are allowed", async () => {
    const f = await buildFixture();
    await expect(
      members.addGuestMember(f.memberId, f.groupId, { displayName: "جدید" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE", status: 403 });
    await expect(
      groups.renameGroup(f.memberId, f.groupId, { name: "نام تازه" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });
    await expect(
      categories.createCategory(f.memberId, f.groupId, { name: "سفارشی" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });
    await expect(
      members.deactivateMember(f.memberId, f.groupId, f.guestMemberId),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });

    // ADMIN may do all of the above.
    await members.addGuestMember(f.adminId, f.groupId, { displayName: "مهمان مدیر" });
    await groups.renameGroup(f.adminId, f.groupId, { name: "نام تازه" });
    await categories.createCategory(f.adminId, f.groupId, { name: "سفارشی" });
  });

  it("only the OWNER can change roles, transfer ownership or delete the group", async () => {
    const f = await buildFixture();
    await expect(
      members.changeMemberRole(f.adminId, f.groupId, f.memberMemberId, { role: "ADMIN" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });
    await expect(
      members.transferOwnership(f.adminId, f.groupId, { memberId: f.adminMemberId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });
    await expect(groups.deleteGroup(f.adminId, f.groupId)).rejects.toMatchObject({
      code: "FORBIDDEN_ROLE",
    });
    await groups.deleteGroup(f.ownerId, f.groupId);
    await expect(groups.getGroup(f.ownerId, f.groupId)).rejects.toMatchObject({
      code: "GROUP_NOT_FOUND",
    });
    expect(await groups.listGroups(f.ownerId)).toHaveLength(0);
    // The soft delete hides the group from EVERY member, not just the
    // owner: it leaves the admin's and the member's lists too, and a
    // direct open by any of them resolves as not-found.
    expect(await groups.listGroups(f.adminId)).toHaveLength(0);
    expect(await groups.listGroups(f.memberId)).toHaveLength(0);
    await expect(groups.getGroup(f.adminId, f.groupId)).rejects.toMatchObject({
      code: "GROUP_NOT_FOUND",
    });
    await expect(groups.getGroup(f.memberId, f.groupId)).rejects.toMatchObject({
      code: "GROUP_NOT_FOUND",
    });
  });

  it("an INACTIVE member gets 403 MEMBER_INACTIVE and loses list visibility", async () => {
    const f = await buildFixture();
    await members.deactivateMember(f.adminId, f.groupId, f.memberMemberId);
    await expect(groups.getGroup(f.memberId, f.groupId)).rejects.toMatchObject({
      code: "MEMBER_INACTIVE",
      status: 403,
    });
    expect(await groups.listGroups(f.memberId)).toHaveLength(0);
  });

  it("member list responses never contain emails (AUTH-6)", async () => {
    const f = await buildFixture();
    const list = await members.listMembers(f.ownerId, f.groupId);
    const serialized = JSON.stringify(list);
    expect(serialized).not.toContain("admin@example.com");
    expect(serialized).not.toContain("member@example.com");
    for (const m of list) expect(m).not.toHaveProperty("email");
  });
});

describe("guests, invitations and claim (GRP-2..5)", () => {
  it("duplicate guest display name in a group → 409 MEMBER_NAME_TAKEN", async () => {
    const f = await buildFixture();
    await expect(
      members.addGuestMember(f.ownerId, f.groupId, { displayName: "مهمان بی‌حساب" }),
    ).rejects.toMatchObject({ code: "MEMBER_NAME_TAKEN", status: 409 });
  });

  it("claim keeps the same member_id and flips GUEST → REGISTERED/ACTIVE", async () => {
    const owner = await registerUser("o@example.com", "مالک");
    const { group } = await groups.createGroup(owner.userId, { name: "گروه" });
    const guest = await members.addGuestMember(owner.userId, group.id, { displayName: "سارا" });
    const sara = await registerUser("sara@example.com", "سارا");
    await inviteAndAccept(owner.userId, group.id, guest.id, "sara@example.com", sara.userId);

    const list = await members.listMembers(owner.userId, group.id);
    const claimed = list.find((m) => m.id === guest.id);
    expect(claimed).toBeDefined();
    expect(claimed!.user_id).toBe(sara.userId);
    expect(claimed!.member_type).toBe("REGISTERED");
    expect(claimed!.status).toBe("ACTIVE");
  });

  it("invitation token is single-use; an expired invitation leaves the guest in place (GRP-4)", async () => {
    const owner = await registerUser("o@example.com", "مالک");
    const { group } = await groups.createGroup(owner.userId, { name: "گروه" });
    const guest = await members.addGuestMember(owner.userId, group.id, { displayName: "رضا" });
    const reza = await registerUser("reza@example.com", "رضا");

    const clock = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    await members.inviteMember(
      owner.userId,
      group.id,
      guest.id,
      { email: "reza@example.com" },
      clock,
    );
    const { rows } = await testPool.query<{ text_body: string }>(
      "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'reza@example.com' ORDER BY created_at DESC LIMIT 1",
    );
    const raw = tokenFromOutboxBody(rows[0].text_body);

    clock.advance(7 * 24 * 60 * 60 * 1000 + 1000);
    await expect(
      members.acceptInvitation(reza.userId, { token: raw }, clock),
    ).rejects.toMatchObject({
      code: "TOKEN_EXPIRED",
    });
    // The guest member survives the expired invitation, still unclaimed.
    const list = await members.listMembers(owner.userId, group.id);
    const still = list.find((m) => m.id === guest.id);
    expect(still!.user_id).toBeNull();
    expect(still!.member_type).toBe("GUEST");

    // A fresh invitation works, and its token cannot be replayed.
    await inviteAndAccept(owner.userId, group.id, guest.id, "reza@example.com", reza.userId);
    const { rows: rows2 } = await testPool.query<{ text_body: string }>(
      "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'reza@example.com' ORDER BY created_at DESC LIMIT 1",
    );
    const raw2 = tokenFromOutboxBody(rows2[0].text_body);
    await expect(members.acceptInvitation(reza.userId, { token: raw2 })).rejects.toMatchObject({
      code: "TOKEN_USED",
    });
  });

  it("claim is rejected when the user already has another membership in the group (GRP-5)", async () => {
    const f = await buildFixture();
    const otherGuest = await members.addGuestMember(f.ownerId, f.groupId, {
      displayName: "مهمان دوم",
    });
    await members.inviteMember(f.ownerId, f.groupId, otherGuest.id, {
      email: "member@example.com",
    });
    const { rows } = await testPool.query<{ text_body: string }>(
      "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'member@example.com' ORDER BY created_at DESC LIMIT 1",
    );
    const raw = tokenFromOutboxBody(rows[0].text_body);
    await expect(members.acceptInvitation(f.memberId, { token: raw })).rejects.toMatchObject({
      code: "ALREADY_MEMBER",
      status: 409,
    });
  });

  it("inviting a registered member → 422 INVITE_NOT_APPLICABLE", async () => {
    const f = await buildFixture();
    await expect(
      members.inviteMember(f.ownerId, f.groupId, f.memberMemberId, { email: "x@example.com" }),
    ).rejects.toMatchObject({ code: "INVITE_NOT_APPLICABLE", status: 422 });
  });
});

describe("roles and ownership (spec §2)", () => {
  it("guest can never become ADMIN; the owner's role is locked; ADMIN cannot demote", async () => {
    const f = await buildFixture();
    await expect(
      members.changeMemberRole(f.ownerId, f.groupId, f.guestMemberId, { role: "ADMIN" }),
    ).rejects.toMatchObject({ code: "GUEST_CANNOT_BE_ADMIN", status: 422 });
    await expect(
      members.changeMemberRole(f.ownerId, f.groupId, f.ownerMemberId, { role: "MEMBER" }),
    ).rejects.toMatchObject({ code: "OWNER_ROLE_LOCKED", status: 422 });
    const promoted = await members.changeMemberRole(f.ownerId, f.groupId, f.memberMemberId, {
      role: "ADMIN",
    });
    expect(promoted.role).toBe("ADMIN");
  });

  it("ownership transfer is atomic: exactly one owner afterwards, old owner becomes ADMIN", async () => {
    const f = await buildFixture();
    await expect(
      members.transferOwnership(f.ownerId, f.groupId, { memberId: f.guestMemberId }),
    ).rejects.toMatchObject({ code: "INVALID_TRANSFER_TARGET", status: 422 });

    const result = await members.transferOwnership(f.ownerId, f.groupId, {
      memberId: f.memberMemberId,
    });
    expect(result.owner_member_id).toBe(f.memberMemberId);

    const { rows } = await testPool.query<{ id: string; role: string; user_id: string }>(
      "SELECT id, role, user_id FROM group_members WHERE group_id = $1 AND role = 'OWNER' AND status = 'ACTIVE'",
      [f.groupId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(f.memberId);
    const { rows: groupRows } = await testPool.query<{ owner_user_id: string }>(
      "SELECT owner_user_id FROM groups WHERE id = $1",
      [f.groupId],
    );
    expect(groupRows[0].owner_user_id).toBe(f.memberId);
    const list = await members.listMembers(f.memberId, f.groupId);
    expect(list.find((m) => m.id === f.ownerMemberId)!.role).toBe("ADMIN");
    // The old owner can no longer transfer.
    await expect(
      members.transferOwnership(f.ownerId, f.groupId, { memberId: f.adminMemberId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });
  });

  it("the database itself refuses a second ACTIVE owner (partial unique index)", async () => {
    const f = await buildFixture();
    await expect(
      testPool.query(
        `INSERT INTO group_members (group_id, user_id, display_name, member_type, role, status)
         VALUES ($1, $2, 'دوم', 'REGISTERED', 'OWNER', 'ACTIVE')`,
        [f.groupId, f.outsiderId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("the owner cannot be deactivated; deactivation is idempotent", async () => {
    const f = await buildFixture();
    await expect(
      members.deactivateMember(f.adminId, f.groupId, f.ownerMemberId),
    ).rejects.toMatchObject({ code: "CANNOT_DEACTIVATE_OWNER", status: 422 });
    const once = await members.deactivateMember(f.ownerId, f.groupId, f.guestMemberId);
    expect(once.status).toBe("INACTIVE");
    const twice = await members.deactivateMember(f.ownerId, f.groupId, f.guestMemberId);
    expect(twice.status).toBe("INACTIVE");
  });
});

describe("member cap (CLARIFY C4)", () => {
  it("the 51st non-inactive member → 422 LIMIT_EXCEEDED", async () => {
    const owner = await registerUser("cap@example.com", "مالک");
    const { group } = await groups.createGroup(owner.userId, { name: "شلوغ" });
    // Owner + 49 guests = 50 via bulk SQL (fast); the service must refuse #51.
    const values: string[] = [];
    const params: unknown[] = [];
    for (let i = 0; i < 49; i++) {
      values.push(`($1, NULL, $${i + 2}, 'GUEST', 'MEMBER', 'ACTIVE')`);
      params.push(`مهمان ${i}`);
    }
    await testPool.query(
      `INSERT INTO group_members (group_id, user_id, display_name, member_type, role, status)
       VALUES ${values.join(",")}`,
      [group.id, ...params],
    );
    await expect(
      members.addGuestMember(owner.userId, group.id, { displayName: "یکی دیگر" }),
    ).rejects.toMatchObject({ code: "LIMIT_EXCEEDED", status: 422 });
  });
});

describe("categories (CAT-2/3)", () => {
  it("custom category lifecycle + cross-group isolation", async () => {
    const f = await buildFixture();
    const other = await registerUser("other@example.com", "دیگری");
    const g2 = await groups.createGroup(other.userId, { name: "گروه دوم" });

    const created = await categories.createCategory(f.adminId, f.groupId, { name: "دارو" });
    await expect(
      categories.createCategory(f.ownerId, f.groupId, { name: "دارو" }),
    ).rejects.toMatchObject({ code: "CATEGORY_NAME_TAKEN", status: 409 });

    // The category id of group 1 must not resolve under group 2.
    await expect(
      categories.archiveCategory(other.userId, g2.group.id, created.id),
    ).rejects.toMatchObject({ code: "CATEGORY_NOT_FOUND", status: 404 });

    const archived = await categories.archiveCategory(f.adminId, f.groupId, created.id);
    expect(archived.archived_at).not.toBeNull();
    const visible = await categories.listCategories(f.memberId, f.groupId);
    expect(visible.map((c) => c.id)).not.toContain(created.id);
    const withArchived = await categories.listCategories(f.memberId, f.groupId, {
      includeArchived: true,
    });
    expect(withArchived.map((c) => c.id)).toContain(created.id);
  });

  it("unarchive restores an archived category (Admin+ only, group-scoped, idempotent)", async () => {
    const f = await buildFixture();
    const other = await registerUser("other2@example.com", "دیگری");
    const g2 = await groups.createGroup(other.userId, { name: "گروه دوم" });

    const created = await categories.createCategory(f.adminId, f.groupId, { name: "دارو" });
    await categories.archiveCategory(f.adminId, f.groupId, created.id);
    const hidden = await categories.listCategories(f.memberId, f.groupId);
    expect(hidden.map((c) => c.id)).not.toContain(created.id);

    // A plain member may not restore (same Admin+ gate as archive).
    await expect(
      categories.unarchiveCategory(f.memberId, f.groupId, created.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN_ROLE", status: 403 });

    // The category id of group 1 must not resolve under group 2.
    await expect(
      categories.unarchiveCategory(other.userId, g2.group.id, created.id),
    ).rejects.toMatchObject({ code: "CATEGORY_NOT_FOUND", status: 404 });

    const restored = await categories.unarchiveCategory(f.adminId, f.groupId, created.id);
    expect(restored.archived_at).toBeNull();
    const visible = await categories.listCategories(f.memberId, f.groupId);
    expect(visible.map((c) => c.id)).toContain(created.id);

    // Restoring an already-active category is a no-op (idempotent).
    const again = await categories.unarchiveCategory(f.ownerId, f.groupId, created.id);
    expect(again.archived_at).toBeNull();
    expect(again.id).toBe(created.id);
  });
});

describe("RLS (ADR-007)", () => {
  it("raw queries through the app role see only the caller's own groups", async () => {
    const f = await buildFixture();
    const appPool = new Pool({ connectionString: APP_TEST_DATABASE_URL });
    try {
      const client = await appPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.user_id', $1, true)", [f.memberId]);
        const { rows } = await client.query<{ id: string }>("SELECT id FROM groups");
        expect(rows.map((r) => r.id)).toEqual([f.groupId]);
        await client.query("COMMIT");

        await client.query("BEGIN");
        await client.query("SELECT set_config('app.user_id', $1, true)", [f.outsiderId]);
        const { rows: none } = await client.query("SELECT id FROM groups");
        expect(none).toHaveLength(0);
        const { rows: noMembers } = await client.query(
          "SELECT id FROM group_members WHERE group_id = $1",
          [f.groupId],
        );
        expect(noMembers).toHaveLength(0);
        await client.query("COMMIT");

        // No user context at all → fails closed.
        await client.query("BEGIN");
        const { rows: unset } = await client.query("SELECT id FROM groups");
        expect(unset).toHaveLength(0);
        await client.query("COMMIT");
      } finally {
        client.release();
      }
    } finally {
      await appPool.end();
    }
  });
});

describe("audit events (GRP-7)", () => {
  it("records group/member lifecycle events with actor and target", async () => {
    const f = await buildFixture();
    await members.changeMemberRole(f.ownerId, f.groupId, f.memberMemberId, { role: "ADMIN" });
    await members.deactivateMember(f.ownerId, f.groupId, f.guestMemberId);
    const { rows } = await testPool.query<{ event_type: string }>(
      "SELECT event_type FROM audit_events WHERE group_id = $1",
      [f.groupId],
    );
    const types = rows.map((r) => r.event_type);
    for (const expected of [
      "GROUP_CREATED",
      "MEMBER_ADDED",
      "MEMBER_INVITED",
      "MEMBER_CLAIMED",
      "MEMBER_ROLE_CHANGED",
      "MEMBER_DEACTIVATED",
    ]) {
      expect(types).toContain(expected);
    }
  });
});
