import { NextResponse } from "next/server";

import { apiHandler, clearSessionCookie } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { revokeAllSessions } from "@/modules/auth/sessions";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/logout-all — revokes every session of the user (AUTH-4). */
export const POST = apiHandler(async (req) => {
  const session = await requireSession(req);
  await revokeAllSessions(session.userId);
  const res = NextResponse.json({ ok: true }, { status: 200 });
  clearSessionCookie(res);
  return res;
});
