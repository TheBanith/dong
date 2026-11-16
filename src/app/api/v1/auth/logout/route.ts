import { NextResponse } from "next/server";

import { apiHandler, clearSessionCookie } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { revokeSessionById } from "@/modules/auth/sessions";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/logout — revokes only the current session. */
export const POST = apiHandler(async (req) => {
  const session = await requireSession(req);
  await revokeSessionById(session.sessionId);
  const res = NextResponse.json({ ok: true }, { status: 200 });
  clearSessionCookie(res);
  return res;
});
