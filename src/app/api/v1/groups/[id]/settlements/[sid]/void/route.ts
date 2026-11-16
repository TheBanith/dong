import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { hashRequest } from "@/modules/expenses/idempotency";
import { requireIdempotencyKey } from "@/modules/expenses/validation";
import { assertUuid } from "@/modules/groups/validation";
import { voidSettlement } from "@/modules/settlements/service";
import { settlementVoidSchema } from "@/modules/settlements/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; sid: string }> };

/** POST /api/v1/groups/{id}/settlements/{sid}/void — void with a reason (Idempotency-Key required). */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, sid } = await params;
    const groupId = assertUuid(id);
    const settlementId = assertUuid(sid);
    const idempotencyKey = requireIdempotencyKey(req);
    const raw = await readJsonBody(req);
    const body = settlementVoidSchema.parse(raw);
    const result = await voidSettlement(
      session.userId,
      groupId,
      settlementId,
      { reason: body.reason },
      {
        idempotencyKey,
        requestHash: hashRequest(
          "POST",
          `/groups/${groupId}/settlements/${settlementId}/void`,
          raw,
        ),
      },
    );
    return NextResponse.json(result.body, { status: result.status });
  })(req);
