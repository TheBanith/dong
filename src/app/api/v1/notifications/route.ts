import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { listNotifications } from "@/modules/notifications/service";

export const dynamic = "force-dynamic";

/** GET /api/v1/notifications — own notifications, newest first + unread_count. */
export const GET = async (req: Request) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const query = new URL(req.url).searchParams;
    const limitRaw = query.get("limit");
    const result = await listNotifications(session.userId, {
      limit: limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
      cursor: query.get("cursor") ?? undefined,
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
