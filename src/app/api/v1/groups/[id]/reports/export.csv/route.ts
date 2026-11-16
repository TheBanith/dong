import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { assertUuid } from "@/modules/groups/validation";
import { buildMonthlyReportCsv } from "@/modules/reports/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/reports/export.csv?year=&month= — UTF-8 BOM CSV. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const groupId = assertUuid(id);
    const query = new URL(req.url).searchParams;
    const year = Number(query.get("year"));
    const month = Number(query.get("month"));
    const { filename, csv } = await buildMonthlyReportCsv(session.userId, groupId, year, month);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  })(req);
