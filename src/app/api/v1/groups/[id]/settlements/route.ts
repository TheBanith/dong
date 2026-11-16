import { NextResponse } from "next/server";

import { systemClock } from "@/adapters/clock";
import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { hashRequest } from "@/modules/expenses/idempotency";
import { requireIdempotencyKey } from "@/modules/expenses/validation";
import { assertUuid } from "@/modules/groups/validation";
import { createSettlement, listSettlements } from "@/modules/settlements/service";
import { settlementBodySchema } from "@/modules/settlements/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/groups/{id}/settlements — record a settlement (Idempotency-Key required). */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const idempotencyKey = requireIdempotencyKey(req);
    const raw = await readJsonBody(req);
    const body = settlementBodySchema.parse(raw);
    const result = await createSettlement(
      session.userId,
      groupId,
      {
        payerMemberId: body.payer_member_id,
        receiverMemberId: body.receiver_member_id,
        amount: body.amount,
        settledOn: body.settled_on ?? null,
        note: body.note ?? null,
      },
      {
        idempotencyKey,
        requestHash: hashRequest("POST", `/groups/${groupId}/settlements`, raw),
        clock: systemClock,
      },
    );
    return NextResponse.json(result.body, { status: result.status });
  })(req);

/** GET /api/v1/groups/{id}/settlements — list (voided included, marked) with cursor pagination. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const query = new URL(req.url).searchParams;
    const limitRaw = query.get("limit");
    const result = await listSettlements(session.userId, groupId, {
      memberId: query.get("member_id") ?? undefined,
      limit: limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
      cursor: query.get("cursor") ?? undefined,
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
