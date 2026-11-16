import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid, changeRoleSchema } from "@/modules/groups/validation";
import { changeMemberRole } from "@/modules/members/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; mid: string }> };

/** PUT /api/v1/groups/{id}/members/{mid}/role — Owner only. */
export const PUT = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, mid } = await params;
    const body = changeRoleSchema.parse(await readJsonBody(req));
    const member = await changeMemberRole(session.userId, assertUuid(id), assertUuid(mid), {
      role: body.role,
    });
    return NextResponse.json({ member }, { status: 200 });
  })(req);
