import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid } from "@/modules/groups/validation";
import { getMonthlyReport } from "@/modules/reports/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/reports/monthly?year=&month= — Jalali monthly report. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const query = new URL(req.url).searchParams;
    const year = Number(query.get("year"));
    const month = Number(query.get("month"));
    const result = await getMonthlyReport(session.userId, groupId, year, month);
    return NextResponse.json(result, { status: 200 });
  })(req);
