import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { listExpenseVersions } from "@/modules/expenses/service";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; eid: string }> };

/** GET /api/v1/groups/{id}/expenses/{eid}/versions — full version history. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, eid } = await params;
    const versions = await listExpenseVersions(session.userId, assertUuid(id), assertUuid(eid));
    return NextResponse.json({ versions }, { status: 200 });
  })(req);
