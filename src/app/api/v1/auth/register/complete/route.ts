import { NextResponse } from "next/server";

import { apiHandler, readJsonBody, setSessionCookie } from "@/lib/http";
import { completeRegistration } from "@/modules/auth/service";
import { registerCompleteSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/register/complete — token + display_name + password → account + session. */
export const POST = apiHandler(async (req, ctx) => {
  const body = registerCompleteSchema.parse(await readJsonBody(req));
  const { user, session } = await completeRegistration(
    { token: body.token, displayName: body.display_name, password: body.password },
    { userAgent: ctx.userAgent, ipAddress: ctx.ipAddress },
  );
  const res = NextResponse.json({ user }, { status: 201 });
  setSessionCookie(res, session.rawToken, session.expiresAt);
  return res;
});
