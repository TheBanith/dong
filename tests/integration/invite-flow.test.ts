import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Seamless invite flow — integration tests against the REAL local
 * PostgreSQL (dong_test):
 *  · the public invitation preview (service + route): valid / invalid /
 *    used / expired tokens, and previewing never consumes the token;
 *  · invite propagation through registration: register/request carries
 *    the invite token into the completion email link (service + route),
 *    so finishing registration can return to /accept-invite.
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
  ensureTestMigrations,
  testPool,
  tokenFromOutboxBody,
  truncateAuthTables,
  truncateGroupTables,
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type MemberService = typeof import("@/modules/members/service");
type DbModule = typeof import("@/db");
type RouteModule = {
  GET?: (req: Request) => Promise<Response>;
  POST?: (req: Request) => Promise<Response>;
};

let auth: AuthService;
let groups: GroupService;
let members: MemberService;
let dbModule: DbModule;
let previewRoute: RouteModule;
let registerRequestRoute: RouteModule;
let rateLimit: typeof import("@/modules/auth/rate-limit");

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

async function latestOutboxBody(email: string): Promise<string> {
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  expect(rows).toHaveLength(1);
  return rows[0].text_body;
}

/** Owner + group + one invited guest; returns ids and the raw invite token. */
async function buildInvitedFixture(inviteeEmail = "invitee@example.com") {
  const owner = await registerUser("owner@example.com", "مالک");
  const group = await groups.createGroup(owner.userId, { name: "گروه تست" });
  const guest = await members.addGuestMember(owner.userId, group.group.id, {
    displayName: "مهمان دعوتی",
  });
  await members.inviteMember(owner.userId, group.group.id, guest.id, { email: inviteeEmail });
  const raw = tokenFromOutboxBody(await latestOutboxBody(inviteeEmail));
  return { owner, groupId: group.group.id, guestId: guest.id, raw };
}

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  dbModule = await import("@/db");
  previewRoute = await import("@/app/api/v1/invitations/preview/route");
  registerRequestRoute = await import("@/app/api/v1/auth/register/request/route");
  rateLimit = await import("@/modules/auth/rate-limit");
});

beforeEach(async () => {
  await truncateGroupTables();
  await truncateAuthTables();
  rateLimit.rateLimiter.reset();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("invitation preview (service)", () => {
  it("returns group name, group id and invited email for a valid token — and never consumes it", async () => {
    const f = await buildInvitedFixture();
    const preview = await members.previewInvitation(f.raw);
    expect(preview).toEqual({
      group_id: f.groupId,
      group_name: "گروه تست",
      email: "invitee@example.com",
    });

    // Previewing again is safe, and the token still accepts afterwards,
    // claiming the SAME guest member row (GRP-5 semantics unchanged).
    await members.previewInvitation(f.raw);
    const invitee = await registerUser("invitee@example.com", "مهمان دعوتی");
    const accepted = await members.acceptInvitation(invitee.userId, { token: f.raw });
    expect(accepted.member.id).toBe(f.guestId);
    expect(accepted.group_id).toBe(f.groupId);
  });

  it("rejects an unknown token as TOKEN_INVALID", async () => {
    await buildInvitedFixture();
    await expect(members.previewInvitation("no-such-token")).rejects.toMatchObject({
      code: "TOKEN_INVALID",
      status: 400,
    });
  });

  it("rejects a used token as TOKEN_USED", async () => {
    const f = await buildInvitedFixture();
    const invitee = await registerUser("invitee@example.com", "مهمان دعوتی");
    await members.acceptInvitation(invitee.userId, { token: f.raw });
    await expect(members.previewInvitation(f.raw)).rejects.toMatchObject({
      code: "TOKEN_USED",
      status: 400,
    });
  });

  it("rejects an expired token as TOKEN_EXPIRED (7-day TTL)", async () => {
    const owner = await registerUser("owner@example.com", "مالک");
    const group = await groups.createGroup(owner.userId, { name: "گروه تست" });
    const guest = await members.addGuestMember(owner.userId, group.group.id, {
      displayName: "مهمان دعوتی",
    });
    const clock = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    await members.inviteMember(
      owner.userId,
      group.group.id,
      guest.id,
      { email: "invitee@example.com" },
      clock,
    );
    const raw = tokenFromOutboxBody(await latestOutboxBody("invitee@example.com"));

    // Still valid at issue time…
    await expect(members.previewInvitation(raw, clock)).resolves.toMatchObject({
      group_name: "گروه تست",
    });
    // …expired once the TTL has passed.
    clock.advance(7 * 24 * 60 * 60 * 1000 + 1000);
    await expect(members.previewInvitation(raw, clock)).rejects.toMatchObject({
      code: "TOKEN_EXPIRED",
      status: 400,
    });
  });
});

describe("invitation preview (route)", () => {
  it("GET returns 200 with the preview for a valid token", async () => {
    const f = await buildInvitedFixture();
    const res = await previewRoute.GET!(
      new Request(`http://test/api/v1/invitations/preview?token=${f.raw}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { group_id: string; group_name: string; email: string };
    expect(body.group_id).toBe(f.groupId);
    expect(body.group_name).toBe("گروه تست");
    expect(body.email).toBe("invitee@example.com");
  });

  it("GET returns the standard error shape for an invalid token", async () => {
    const res = await previewRoute.GET!(
      new Request("http://test/api/v1/invitations/preview?token=definitely-not-a-token"),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      error: { code: string; message: string; request_id: string };
    };
    expect(body.error.code).toBe("TOKEN_INVALID");
    expect(typeof body.error.message).toBe("string");
    expect(body.error.request_id).toBeTruthy();
  });

  it("GET without a token is a validation error", async () => {
    const res = await previewRoute.GET!(new Request("http://test/api/v1/invitations/preview"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("invite propagation through registration", () => {
  it("service: the completion link carries the invite when one is supplied", async () => {
    await auth.requestRegistration("new@example.com", { inviteToken: "invite-tok-1" });
    const body = await latestOutboxBody("new@example.com");
    expect(body).toContain("/register/complete?token=");
    expect(body).toContain("&invite=invite-tok-1");
  });

  it("service: no invite parameter is added when none is supplied", async () => {
    await auth.requestRegistration("plain@example.com");
    const body = await latestOutboxBody("plain@example.com");
    expect(body).toContain("/register/complete?token=");
    expect(body).not.toContain("invite=");
  });

  it("route: POST with invite_token embeds it in the emailed completion link", async () => {
    const res = await registerRequestRoute.POST!(
      new Request("http://test/api/v1/auth/register/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "via-route@example.com", invite_token: "route-tok-9" }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await latestOutboxBody("via-route@example.com");
    expect(body).toContain("&invite=route-tok-9");
  });

  it("route: an over-long invite_token is rejected as a validation error", async () => {
    const res = await registerRequestRoute.POST!(
      new Request("http://test/api/v1/auth/register/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "long@example.com", invite_token: "x".repeat(513) }),
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });
});
