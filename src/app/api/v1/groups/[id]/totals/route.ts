import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { getGroupTotals } from "@/modules/balances/service";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/totals — Action Dock totals (T3,
 *  DEC-2026-11-18-C): Σ non-deleted expense totals + the caller's Σ
 *  shares; settlements excluded. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const result = await getGroupTotals(session.userId, assertUuid(id));
    return NextResponse.json(result, { status: 200 });
  })(req);
