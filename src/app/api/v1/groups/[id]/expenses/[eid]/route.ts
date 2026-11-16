import { NextResponse } from "next/server";

import { systemClock } from "@/adapters/clock";
import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { hashRequest } from "@/modules/expenses/idempotency";
import { toExpenseUpdateInput } from "@/modules/expenses/mapping";
import { deleteExpense, getExpense, updateExpense } from "@/modules/expenses/service";
import { expenseUpdateSchema, requireIdempotencyKey } from "@/modules/expenses/validation";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; eid: string }> };

/** GET /api/v1/groups/{id}/expenses/{eid} — detail + payers + splits. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, eid } = await params;
    const expense = await getExpense(session.userId, assertUuid(id), assertUuid(eid));
    return NextResponse.json(expense, { status: 200 });
  })(req);

/** PUT /api/v1/groups/{id}/expenses/{eid} — edit (expected_version + Idempotency-Key). */
export const PUT = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, eid } = await params;
    const groupId = assertUuid(id);
    const expenseId = assertUuid(eid);
    const idempotencyKey = requireIdempotencyKey(req);
    const raw = await readJsonBody(req);
    const body = expenseUpdateSchema.parse(raw);
    const result = await updateExpense(
      session.userId,
      groupId,
      expenseId,
      toExpenseUpdateInput(body),
      {
        idempotencyKey,
        requestHash: hashRequest("PUT", `/groups/${groupId}/expenses/${expenseId}`, raw),
        clock: systemClock,
      },
    );
    return NextResponse.json(result.body, { status: result.status });
  })(req);

/** DELETE /api/v1/groups/{id}/expenses/{eid} — soft delete (Idempotency-Key required). */
export const DELETE = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, eid } = await params;
    const groupId = assertUuid(id);
    const expenseId = assertUuid(eid);
    const idempotencyKey = requireIdempotencyKey(req);
    const result = await deleteExpense(session.userId, groupId, expenseId, {
      idempotencyKey,
      requestHash: hashRequest("DELETE", `/groups/${groupId}/expenses/${expenseId}`, null),
    });
    return NextResponse.json(result.body, { status: result.status });
  })(req);
