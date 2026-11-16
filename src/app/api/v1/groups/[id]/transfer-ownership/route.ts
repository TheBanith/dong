import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid, transferOwnershipSchema } from "@/modules/groups/validation";
import { transferOwnership } from "@/modules/members/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/groups/{id}/transfer-ownership — Owner only, atomic. */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const body = transferOwnershipSchema.parse(await readJsonBody(req));
    const result = await transferOwnership(session.userId, assertUuid(id), {
      memberId: assertUuid(body.member_id),
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
