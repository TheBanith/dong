import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { listGroupActivity } from "@/modules/activity/service";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/activity — group timeline (A1, DEC-2026-11-18-C),
 *  newest first, cursor pagination like /notifications. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const query = new URL(req.url).searchParams;
    const limitRaw = query.get("limit");
    const result = await listGroupActivity(session.userId, assertUuid(id), {
      limit: limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
      cursor: query.get("cursor") ?? undefined,
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
