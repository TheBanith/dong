import { NextResponse } from "next/server";

import { apiHandler, clientIpKey, readJsonBody } from "@/lib/http";
import { enforceRateLimit, RATE_LIMITS } from "@/modules/auth/rate-limit";
import { requestPasswordReset } from "@/modules/auth/service";
import { forgotPasswordSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/auth/password/forgot — ALWAYS the same response, whether or
 * not an account exists for the email (anti-enumeration).
 */
export const POST = apiHandler(async (req, ctx) => {
  enforceRateLimit(
    `forgot:ip:${clientIpKey(ctx)}`,
    RATE_LIMITS.forgotPerIp.limit,
    RATE_LIMITS.forgotPerIp.windowMs,
  );
  const { email } = forgotPasswordSchema.parse(await readJsonBody(req));
  enforceRateLimit(
    `link:email:${email}`,
    RATE_LIMITS.linkPerEmail.limit,
    RATE_LIMITS.linkPerEmail.windowMs,
  );
  await requestPasswordReset(email);
  return NextResponse.json({ ok: true }, { status: 200 });
});
