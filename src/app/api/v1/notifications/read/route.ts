import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { markNotificationsRead } from "@/modules/notifications/service";
import { markReadBodySchema } from "@/modules/notifications/validation";

export const dynamic = "force-dynamic";

/** POST /api/v1/notifications/read — mark {ids} or {all: true} as read. */
export const POST = async (req: Request) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const body = markReadBodySchema.parse(await readJsonBody(req));
    const result = await markNotificationsRead(session.userId, body);
    return NextResponse.json(result, { status: 200 });
  })(req);
