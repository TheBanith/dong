import { NextResponse } from "next/server";

import { apiHandler, clientIpKey, readJsonBody, setSessionCookie } from "@/lib/http";
import { enforceRateLimit, RATE_LIMITS } from "@/modules/auth/rate-limit";
import { login } from "@/modules/auth/service";
import { loginSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/login — email + password → session cookie. */
export const POST = apiHandler(async (req, ctx) => {
  enforceRateLimit(
    `login:ip:${clientIpKey(ctx)}`,
    RATE_LIMITS.loginPerIp.limit,
    RATE_LIMITS.loginPerIp.windowMs,
  );
  const body = loginSchema.parse(await readJsonBody(req));
  const { user, session } = await login(
    { email: body.email, password: body.password },
    { userAgent: ctx.userAgent, ipAddress: ctx.ipAddress },
  );
  const res = NextResponse.json({ user }, { status: 200 });
  setSessionCookie(res, session.rawToken, session.expiresAt);
  return res;
});
