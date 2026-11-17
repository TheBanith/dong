import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { unarchiveCategory } from "@/modules/groups/categories";
import { assertUuid } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; cid: string }> };

/** POST /api/v1/groups/{id}/categories/{cid}/unarchive — Admin+. */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id, cid } = await params;
    const category = await unarchiveCategory(session.userId, assertUuid(id), assertUuid(cid));
    return NextResponse.json({ category }, { status: 200 });
  })(req);
