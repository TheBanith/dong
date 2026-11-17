import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { acceptInvitationSchema } from "@/modules/groups/validation";
import { previewInvitation } from "@/modules/members/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/invitations/preview?token=… — public preview for the invite
 * landing page. The one-time token is the credential; the response is the
 * group name + invited email, and the token is NOT consumed. Invalid,
 * used or expired tokens return the standard error shape
 * (TOKEN_INVALID / TOKEN_USED / TOKEN_EXPIRED).
 */
export const GET = apiHandler(async (req) => {
  const { token } = acceptInvitationSchema.parse({
    token: new URL(req.url).searchParams.get("token") ?? "",
  });
  const result = await previewInvitation(token);
  return NextResponse.json(result, { status: 200 });
});
