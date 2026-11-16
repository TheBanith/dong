import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { acceptInvitationSchema } from "@/modules/groups/validation";
import { acceptInvitation } from "@/modules/members/service";

export const dynamic = "force-dynamic";

/** POST /api/v1/invitations/accept — claim/join via a one-time invitation token. */
export const POST = apiHandler(async (req) => {
  const session = await requireSession(req);
  const body = acceptInvitationSchema.parse(await readJsonBody(req));
  const result = await acceptInvitation(session.userId, { token: body.token });
  return NextResponse.json(result, { status: 200 });
});
