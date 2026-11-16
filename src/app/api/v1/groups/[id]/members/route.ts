import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid, addGuestMemberSchema } from "@/modules/groups/validation";
import { addGuestMember, listMembers } from "@/modules/members/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/members — member list (no emails, AUTH-6). */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const members = await listMembers(session.userId, assertUuid(id));
    return NextResponse.json({ members }, { status: 200 });
  })(req);

/** POST /api/v1/groups/{id}/members — add a guest member (Admin+). */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const body = addGuestMemberSchema.parse(await readJsonBody(req));
    const member = await addGuestMember(session.userId, assertUuid(id), {
      displayName: body.display_name,
    });
    return NextResponse.json({ member }, { status: 201 });
  })(req);
