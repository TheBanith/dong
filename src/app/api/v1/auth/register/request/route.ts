import { NextResponse } from "next/server";

import { apiHandler, clientIpKey, readJsonBody } from "@/lib/http";
import { enforceRateLimit, RATE_LIMITS } from "@/modules/auth/rate-limit";
import { requestRegistration } from "@/modules/auth/service";
import { registerRequestSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/auth/register/request — sends a registration link.
 * The response is ALWAYS the same, whether or not the email is already
 * registered (anti-enumeration, api-spec).
 */
export const POST = apiHandler(async (req, ctx) => {
  enforceRateLimit(
    `register:ip:${clientIpKey(ctx)}`,
    RATE_LIMITS.registerPerIp.limit,
    RATE_LIMITS.registerPerIp.windowMs,
  );
  const { email, invite_token } = registerRequestSchema.parse(await readJsonBody(req));
  enforceRateLimit(
    `link:email:${email}`,
    RATE_LIMITS.linkPerEmail.limit,
    RATE_LIMITS.linkPerEmail.windowMs,
  );
  await requestRegistration(email, { inviteToken: invite_token });
  return NextResponse.json({ ok: true }, { status: 200 });
});
