import { NextResponse } from "next/server";

import { systemClock } from "@/adapters/clock";
import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { toExpenseInput } from "@/modules/expenses/mapping";
import { previewExpense } from "@/modules/expenses/service";
import { expenseBodySchema } from "@/modules/expenses/validation";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/groups/{id}/expenses/preview — compute splits, persist nothing. */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const body = expenseBodySchema.parse(await readJsonBody(req));
    const result = await previewExpense(session.userId, groupId, toExpenseInput(body), systemClock);
    return NextResponse.json(result, { status: 200 });
  })(req);
