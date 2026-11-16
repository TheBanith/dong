import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { getGroupBalances } from "@/modules/balances/service";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/balances — per-member balances + total (always 0). */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const result = await getGroupBalances(session.userId, assertUuid(id));
    return NextResponse.json(result, { status: 200 });
  })(req);
