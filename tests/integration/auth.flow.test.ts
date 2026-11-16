import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 1 integration tests against the REAL local PostgreSQL (dong_test) —
 * test-plan §۴/§۷: full auth flow, token expiry/reuse, reset flow,
 * anti-enumeration, outbox processing, RLS behaviour.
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
import { FakeEmailAdapter } from "@/adapters/email";
import {
  APP_TEST_DATABASE_URL,
  ensureTestMigrations,
  testPool,
  tokenFromOutboxBody,
  truncateAuthTables,
} from "../helpers/test-db";

type Service = typeof import("@/modules/auth/service");
type Sessions = typeof import("@/modules/auth/sessions");
type Tokens = typeof import("@/modules/auth/tokens");
type Outbox = typeof import("@/jobs/email-outbox");
type DbModule = typeof import("@/db");
type Transactions = typeof import("@/db/transactions");
type RateLimit = typeof import("@/modules/auth/rate-limit");

let service: Service;
let sessions: Sessions;
let tokens: Tokens;
let outbox: Outbox;
let dbModule: DbModule;
let transactions: Transactions;
let rateLimit: RateLimit;

const PASSWORD = "sup3r-secret-pw";

async function registerUser(email: string, displayName = "کاربر تست"): Promise<{ userId: string }> {
  await service.requestRegistration(email);
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  expect(rows).toHaveLength(1);
  const raw = tokenFromOutboxBody(rows[0].text_body);
  const { user } = await service.completeRegistration({
    token: raw,
    displayName,
    password: PASSWORD,
  });
  return { userId: user.id };
}

beforeAll(async () => {
  await ensureTestMigrations();
  service = await import("@/modules/auth/service");
  sessions = await import("@/modules/auth/sessions");
  tokens = await import("@/modules/auth/tokens");
  outbox = await import("@/jobs/email-outbox");
  dbModule = await import("@/db");
  transactions = await import("@/db/transactions");
  rateLimit = await import("@/modules/auth/rate-limit");
});

beforeEach(async () => {
  await truncateAuthTables();
  rateLimit.rateLimiter.reset();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("register → outbox → complete → login → me → logout", () => {
  it("runs the full flow; outbox email carries a link and never a password", async () => {
    await service.requestRegistration("Flow@Example.com");

    const { rows: outboxRows } = await testPool.query<{
      to_email: string;
      subject: string;
      text_body: string;
      status: string;
    }>("SELECT to_email, subject, text_body, status FROM email_outbox");
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0].to_email).toBe("flow@example.com");
    expect(outboxRows[0].status).toBe("PENDING");
    expect(outboxRows[0].text_body).toContain("/register/complete?token=");
    expect(outboxRows[0].text_body).not.toContain(PASSWORD);

    const raw = tokenFromOutboxBody(outboxRows[0].text_body);
    const { user, session } = await service.completeRegistration({
      token: raw,
      displayName: "فلو تست",
      password: PASSWORD,
    });
    expect(user.email).toBe("flow@example.com");

    // Session resolves, /me works through the RLS-scoped app role.
    const resolved = await sessions.resolveSession(session.rawToken);
    expect(resolved?.userId).toBe(user.id);
    const me = await service.getMe(user.id);
    expect(me.display_name).toBe("فلو تست");

    // The DB never stores raw tokens (sessions or auth tokens).
    const { rows: sessionRows } = await testPool.query<{ token_hash: string }>(
      "SELECT token_hash FROM sessions",
    );
    expect(sessionRows[0].token_hash).toBe(tokens.hashToken(session.rawToken));
    expect(sessionRows[0].token_hash).not.toBe(session.rawToken);

    // Logout kills the session.
    await sessions.revokeSessionById(session.sessionId);
    expect(await sessions.resolveSession(session.rawToken)).toBeNull();

    // Login again with the password; wrong password is a generic 401.
    await expect(
      service.login({ email: "flow@example.com", password: "wrong-password" }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
    const loggedIn = await service.login({ email: "flow@example.com", password: PASSWORD });
    expect(loggedIn.user.id).toBe(user.id);
    expect(await sessions.resolveSession(loggedIn.session.rawToken)).not.toBeNull();
  });
});

describe("anti-enumeration (T1.9 in brief / api-spec)", () => {
  it("register/request for an existing email sends nothing and changes nothing observable", async () => {
    await registerUser("taken@example.com");
    const before = await testPool.query("SELECT count(*)::int AS n FROM email_outbox");
    await service.requestRegistration("taken@example.com");
    const after = await testPool.query("SELECT count(*)::int AS n FROM email_outbox");
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("password/forgot for an unknown email creates no outbox row", async () => {
    await service.requestPasswordReset("ghost@example.com");
    const { rows } = await testPool.query("SELECT count(*)::int AS n FROM email_outbox");
    expect(rows[0].n).toBe(0);
  });
});

describe("one-time token semantics", () => {
  it("rejects an expired registration token with TOKEN_EXPIRED", async () => {
    const clock = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    const issued = await tokens.issueToken({
      purpose: "REGISTER",
      email: "late@example.com",
      clock,
    });
    clock.advance(24 * 60 * 60 * 1000 + 1000);
    await expect(tokens.consumeToken(issued.raw, "REGISTER", clock)).rejects.toMatchObject({
      code: "TOKEN_EXPIRED",
    });
  });

  it("registration link lives exactly 30 minutes (DEC-2026-11-16-C)", async () => {
    const clock = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    const fresh = await tokens.issueToken({
      purpose: "REGISTER",
      email: "within@example.com",
      clock,
    });
    clock.advance(29 * 60 * 1000);
    await expect(tokens.consumeToken(fresh.raw, "REGISTER", clock)).resolves.toMatchObject({
      email: "within@example.com",
    });

    const clock2 = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    const stale = await tokens.issueToken({
      purpose: "REGISTER",
      email: "beyond@example.com",
      clock: clock2,
    });
    clock2.advance(30 * 60 * 1000 + 1000);
    await expect(tokens.consumeToken(stale.raw, "REGISTER", clock2)).rejects.toMatchObject({
      code: "TOKEN_EXPIRED",
    });
  });

  it("rejects a reused token with TOKEN_USED", async () => {
    const issued = await tokens.issueToken({ purpose: "REGISTER", email: "once@example.com" });
    await tokens.consumeToken(issued.raw, "REGISTER");
    await expect(tokens.consumeToken(issued.raw, "REGISTER")).rejects.toMatchObject({
      code: "TOKEN_USED",
    });
  });

  it("rejects an unknown token with TOKEN_INVALID and enforces purpose scope", async () => {
    await expect(tokens.consumeToken("not-a-real-token-value", "REGISTER")).rejects.toMatchObject({
      code: "TOKEN_INVALID",
    });
    const issued = await tokens
      .issueToken({
        purpose: "PASSWORD_RESET",
        userId: "00000000-0000-0000-0000-000000000000",
      })
      .catch(() => null);
    // FK prevents orphan reset tokens; use a real user instead:
    expect(issued).toBeNull();
    const { userId } = await registerUser("scope@example.com");
    const reset = await tokens.issueToken({ purpose: "PASSWORD_RESET", userId });
    await expect(tokens.consumeToken(reset.raw, "REGISTER")).rejects.toMatchObject({
      code: "TOKEN_INVALID",
    });
  });
});

describe("password reset flow", () => {
  it("resets end-to-end, revokes prior sessions, old password stops working", async () => {
    const { userId } = await registerUser("reset@example.com");
    const firstLogin = await service.login({ email: "reset@example.com", password: PASSWORD });
    expect(await sessions.resolveSession(firstLogin.session.rawToken)).not.toBeNull();

    await service.requestPasswordReset("reset@example.com");
    const { rows } = await testPool.query<{ text_body: string }>(
      "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'reset@example.com' ORDER BY created_at DESC LIMIT 1",
    );
    const raw = tokenFromOutboxBody(rows[0].text_body);
    expect(rows[0].text_body).toContain("/reset-password?token=");

    await service.resetPassword({ token: raw, password: "brand-new-pw-42" });

    // Prior session revoked by the reset.
    expect(await sessions.resolveSession(firstLogin.session.rawToken)).toBeNull();
    await expect(
      service.login({ email: "reset@example.com", password: PASSWORD }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    const relogin = await service.login({
      email: "reset@example.com",
      password: "brand-new-pw-42",
    });
    expect(relogin.user.id).toBe(userId);
  });
});

describe("logout-all (AUTH-4)", () => {
  it("revokes every session of the user", async () => {
    const { userId } = await registerUser("multi@example.com");
    const a = await service.login({ email: "multi@example.com", password: PASSWORD });
    const b = await service.login({ email: "multi@example.com", password: PASSWORD });
    expect(await sessions.resolveSession(a.session.rawToken)).not.toBeNull();
    expect(await sessions.resolveSession(b.session.rawToken)).not.toBeNull();
    await sessions.revokeAllSessions(userId);
    expect(await sessions.resolveSession(a.session.rawToken)).toBeNull();
    expect(await sessions.resolveSession(b.session.rawToken)).toBeNull();
  });
});

describe("email outbox worker processing", () => {
  it("sends pending rows via the adapter and marks them SENT", async () => {
    await service.requestRegistration("worker@example.com");
    const fake = new FakeEmailAdapter();
    const result = await outbox.processOutboxBatch({ adapter: fake, db: testPool });
    expect(result).toMatchObject({ claimed: 1, sent: 1, failed: 0, dead: 0 });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].to).toBe("worker@example.com");
    const { rows } = await testPool.query<{ status: string; sent_at: Date | null }>(
      "SELECT status, sent_at FROM email_outbox",
    );
    expect(rows[0].status).toBe("SENT");
    expect(rows[0].sent_at).not.toBeNull();
  });

  it("retries with backoff and marks DEAD after 5 attempts", async () => {
    await service.requestRegistration("fail@example.com");
    const failing = {
      send: async () => {
        throw new Error("provider down");
      },
    };
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await outbox.processOutboxBatch({ adapter: failing, db: testPool });
      expect(result.claimed).toBe(1);
      const { rows } = await testPool.query<{ status: string; attempts: number }>(
        "SELECT status, attempts FROM email_outbox",
      );
      expect(rows[0].attempts).toBe(attempt);
      if (attempt < 5) {
        expect(rows[0].status).toBe("PENDING");
        // Make the row due again for the next batch.
        await testPool.query(
          "UPDATE email_outbox SET next_attempt_at = now() - interval '1 second'",
        );
      } else {
        expect(rows[0].status).toBe("DEAD");
      }
    }
    const after = await outbox.processOutboxBatch({ adapter: failing, db: testPool });
    expect(after.claimed).toBe(0);
  });
});

describe("RLS groundwork (ADR-007)", () => {
  it("app role sees only its own user row inside a user transaction", async () => {
    const a = await registerUser("rls-a@example.com");
    const b = await registerUser("rls-b@example.com");

    const seenByA = await transactions.withUserTransaction(a.userId, async (client) => {
      const { rows } = await client.query<{ id: string }>("SELECT id FROM users");
      return rows.map((r) => r.id);
    });
    expect(seenByA).toEqual([a.userId]);

    const seenByB = await transactions.withUserTransaction(b.userId, async (client) => {
      const { rows } = await client.query<{ id: string }>("SELECT id FROM users");
      return rows.map((r) => r.id);
    });
    expect(seenByB).toEqual([b.userId]);
  });

  it("app role without a user context sees zero rows (fail-closed)", async () => {
    await registerUser("rls-c@example.com");
    const client = await dbModule.appPool.connect();
    try {
      const { rows } = await client.query("SELECT id FROM users");
      expect(rows).toHaveLength(0);
    } finally {
      client.release();
    }
  });

  it("app role has no access to email_outbox at all", async () => {
    await service.requestRegistration("rls-outbox@example.com");
    const client = await dbModule.appPool.connect();
    try {
      await expect(client.query("SELECT id FROM email_outbox")).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      client.release();
    }
    expect(APP_TEST_DATABASE_URL).toContain("dong_test");
  });
});
