import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level integration tests: handlers are invoked directly with real
 * Request objects against the real dong_test database — covering the
 * router-auth endpoints (DEC-2026-11-18-A: lookup + immediate register),
 * the session cookie contract, /api/v1/me auth, and the rate limits
 * (429 + Retry-After) on lookup, register and login.
 */

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_test";
process.env.APP_DATABASE_URL =
  process.env.APP_TEST_DATABASE_URL ??
  "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_test";
process.env.APP_BASE_URL = "http://localhost:3000";

import { ensureTestMigrations, testPool, truncateAuthTables } from "../helpers/test-db";

type RouteModule = {
  POST?: (req: Request) => Promise<Response>;
  GET?: (req: Request) => Promise<Response>;
};

let registerRoute: RouteModule;
let lookupRoute: RouteModule;
let loginRoute: RouteModule;
let logoutRoute: RouteModule;
let meRoute: RouteModule;
let rateLimit: typeof import("@/modules/auth/rate-limit");
let dbModule: typeof import("@/db");

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function registerViaRoute(email: string): Promise<Response> {
  return registerRoute.POST!(
    jsonRequest("http://test/api/v1/auth/register", {
      email,
      display_name: "کاربر مسیر",
      password: "route-password-1",
    }),
  );
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRoute = await import("@/app/api/v1/auth/register/route");
  lookupRoute = await import("@/app/api/v1/auth/lookup/route");
  loginRoute = await import("@/app/api/v1/auth/login/route");
  logoutRoute = await import("@/app/api/v1/auth/logout/route");
  meRoute = await import("@/app/api/v1/me/route");
  rateLimit = await import("@/modules/auth/rate-limit");
  dbModule = await import("@/db");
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

describe("HTTP auth flow", () => {
  it("register sets an HttpOnly SameSite=Lax session cookie; /me works; logout revokes", async () => {
    const res = await registerViaRoute("http@example.com");
    expect(res.status).toBe(201);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("dong_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=lax");
    expect(setCookie).toContain("Path=/");

    const cookie = setCookie.split(";")[0];
    const meRes = await meRoute.GET!(new Request("http://test/api/v1/me", { headers: { cookie } }));
    expect(meRes.status).toBe(200);
    const meBody = await meRes.json();
    expect(meBody.user.email).toBe("http@example.com");

    const logoutRes = await logoutRoute.POST!(
      new Request("http://test/api/v1/auth/logout", { method: "POST", headers: { cookie } }),
    );
    expect(logoutRes.status).toBe(200);

    const meAfter = await meRoute.GET!(
      new Request("http://test/api/v1/me", { headers: { cookie } }),
    );
    expect(meAfter.status).toBe(401);
    expect((await meAfter.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("register with an existing email is 409 EMAIL_TAKEN (the UI routes to login)", async () => {
    const first = await registerViaRoute("dupe@example.com");
    expect(first.status).toBe(201);
    const second = await registerViaRoute("dupe@example.com");
    expect(second.status).toBe(409);
    const body = await second.json();
    expect(body.error.code).toBe("EMAIL_TAKEN");
    expect(body.error).toHaveProperty("request_id");
  });

  it("register rejects a short password with the standard error shape (C2: min 8)", async () => {
    const res = await registerRoute.POST!(
      jsonRequest("http://test/api/v1/auth/register", {
        email: "weak@example.com",
        display_name: "ضعیف",
        password: "short",
      }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.fields).toHaveProperty("password");
  });

  it("validation failures use the standard error shape", async () => {
    const res = await loginRoute.POST!(
      jsonRequest("http://test/api/v1/auth/login", { email: "not-an-email", password: "x" }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error).toHaveProperty("request_id");
    expect(body.error.fields).toHaveProperty("email");
  });

  it("login is rate limited: 5/min/IP → 429 RATE_LIMITED with Retry-After", async () => {
    await registerViaRoute("limited@example.com");
    rateLimit.rateLimiter.reset();

    for (let i = 0; i < 5; i++) {
      const res = await loginRoute.POST!(
        jsonRequest("http://test/api/v1/auth/login", {
          email: "limited@example.com",
          password: "wrong-password",
        }),
      );
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe("INVALID_CREDENTIALS");
    }
    const sixth = await loginRoute.POST!(
      jsonRequest("http://test/api/v1/auth/login", {
        email: "limited@example.com",
        password: "wrong-password",
      }),
    );
    expect(sixth.status).toBe(429);
    expect((await sixth.json()).error.code).toBe("RATE_LIMITED");
    expect(Number(sixth.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});

describe("lookup endpoint (DEC-2026-11-18-A)", () => {
  it("reports { exists: false } for a new email and { exists: true } after registration", async () => {
    const before = await lookupRoute.POST!(
      jsonRequest("http://test/api/v1/auth/lookup", { email: "fresh@example.com" }),
    );
    expect(before.status).toBe(200);
    expect(await before.json()).toEqual({ exists: false });

    await registerViaRoute("fresh@example.com");
    rateLimit.rateLimiter.reset();

    const after = await lookupRoute.POST!(
      jsonRequest("http://test/api/v1/auth/lookup", { email: "FRESH@example.com" }),
    );
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ exists: true });
  });

  it("rejects an invalid email with the standard error shape", async () => {
    const res = await lookupRoute.POST!(
      jsonRequest("http://test/api/v1/auth/lookup", { email: "not-an-email" }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.fields).toHaveProperty("email");
  });

  it("is rate limited like login: 5/min/IP → 429 RATE_LIMITED with Retry-After", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await lookupRoute.POST!(
        jsonRequest("http://test/api/v1/auth/lookup", { email: "probe@example.com" }),
      );
      expect(res.status).toBe(200);
    }
    const sixth = await lookupRoute.POST!(
      jsonRequest("http://test/api/v1/auth/lookup", { email: "probe@example.com" }),
    );
    expect(sixth.status).toBe(429);
    expect((await sixth.json()).error.code).toBe("RATE_LIMITED");
    expect(Number(sixth.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});

describe("register endpoint rate limit (DEC-2026-11-18-A)", () => {
  it("allows 3/hour/IP and then answers 429 RATE_LIMITED with Retry-After", async () => {
    for (const email of ["one@example.com", "two@example.com", "three@example.com"]) {
      const res = await registerViaRoute(email);
      expect(res.status).toBe(201);
    }
    const fourth = await registerViaRoute("four@example.com");
    expect(fourth.status).toBe(429);
    expect((await fourth.json()).error.code).toBe("RATE_LIMITED");
    expect(Number(fourth.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});
