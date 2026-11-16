import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid } from "@/modules/groups/validation";
import { deactivateMember } from "@/modules/members/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; mid: string }> };

/** POST /api/v1/groups/{id}/members/{mid}/deactivate — Admin+; never the Owner. */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, mid } = await params;
    const member = await deactivateMember(session.userId, assertUuid(id), assertUuid(mid));
    return NextResponse.json({ member }, { status: 200 });
  })(req);
