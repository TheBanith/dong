import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid } from "@/modules/groups/validation";
import { getSettlementSuggestions } from "@/modules/settlements/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/settlement-suggestions — Simplify Debts, display-only (BAL-4). */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const result = await getSettlementSuggestions(session.userId, assertUuid(id));
    return NextResponse.json(result, { status: 200 });
  })(req);
