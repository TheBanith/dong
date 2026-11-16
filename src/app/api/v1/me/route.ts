import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { getMe } from "@/modules/auth/service";

export const dynamic = "force-dynamic";

/** GET /api/v1/me — the caller's own profile (email is only ever shown to its owner, P10). */
export const GET = apiHandler(async (req) => {
  const session = await requireSession(req);
  const user = await getMe(session.userId);
  return NextResponse.json({ user }, { status: 200 });
});
