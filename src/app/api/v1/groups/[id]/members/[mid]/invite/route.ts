import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid, inviteMemberSchema } from "@/modules/groups/validation";
import { inviteMember } from "@/modules/members/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; mid: string }> };

/** POST /api/v1/groups/{id}/members/{mid}/invite — email invitation (Admin+). */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, mid } = await params;
    const body = inviteMemberSchema.parse(await readJsonBody(req));
    const result = await inviteMember(session.userId, assertUuid(id), assertUuid(mid), {
      email: body.email,
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
