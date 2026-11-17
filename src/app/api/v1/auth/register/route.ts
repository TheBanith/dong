import { NextResponse } from "next/server";

import { apiHandler, clientIpKey, readJsonBody, setSessionCookie } from "@/lib/http";
import { enforceRateLimit, RATE_LIMITS } from "@/modules/auth/rate-limit";
import { registerUser } from "@/modules/auth/service";
import { registerSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/auth/register — immediate registration (DEC-2026-11-18-A):
 * email + display_name + password → account + session cookie (201).
 * No verification email is sent. An existing email is 409 EMAIL_TAKEN,
 * which the entry UI maps to the login step.
 */
export const POST = apiHandler(async (req, ctx) => {
  enforceRateLimit(
    `register:ip:${clientIpKey(ctx)}`,
    RATE_LIMITS.registerPerIp.limit,
    RATE_LIMITS.registerPerIp.windowMs,
  );
  const body = registerSchema.parse(await readJsonBody(req));
  const { user, session } = await registerUser(
    { email: body.email, displayName: body.display_name, password: body.password },
    { userAgent: ctx.userAgent, ipAddress: ctx.ipAddress },
  );
  const res = NextResponse.json({ user }, { status: 201 });
  setSessionCookie(res, session.rawToken, session.expiresAt);
  return res;
});
