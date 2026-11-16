import { NextResponse } from "next/server";

import { systemClock } from "@/adapters/clock";
import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { hashRequest } from "@/modules/expenses/idempotency";
import { toExpenseInput } from "@/modules/expenses/mapping";
import { createExpense, listExpenses } from "@/modules/expenses/service";
import { expenseBodySchema, requireIdempotencyKey } from "@/modules/expenses/validation";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/groups/{id}/expenses — create an expense (Idempotency-Key required). */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const idempotencyKey = requireIdempotencyKey(req);
    const raw = await readJsonBody(req);
    const body = expenseBodySchema.parse(raw);
    const result = await createExpense(session.userId, groupId, toExpenseInput(body), {
      idempotencyKey,
      requestHash: hashRequest("POST", `/groups/${groupId}/expenses`, raw),
      clock: systemClock,
    });
    return NextResponse.json(result.body, { status: result.status });
  })(req);

/** GET /api/v1/groups/{id}/expenses — list with filters + cursor pagination. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const query = new URL(req.url).searchParams;
    const limitRaw = query.get("limit");
    const result = await listExpenses(session.userId, groupId, {
      from: query.get("from") ?? undefined,
      to: query.get("to") ?? undefined,
      categoryId: query.get("category_id") ?? undefined,
      memberId: query.get("member_id") ?? undefined,
      includeDeleted:
        query.get("include_deleted") === "1" || query.get("include_deleted") === "true",
      limit: limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
      cursor: query.get("cursor") ?? undefined,
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
