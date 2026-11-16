import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { createCategory, listCategories } from "@/modules/groups/categories";
import { assertUuid, createCategorySchema } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id}/categories — archived hidden unless ?include_archived=1. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const includeArchived = new URL(req.url).searchParams.get("include_archived") === "1";
    const categories = await listCategories(session.userId, assertUuid(id), { includeArchived });
    return NextResponse.json({ categories }, { status: 200 });
  })(req);

/** POST /api/v1/groups/{id}/categories — custom category (Admin+). */
export const POST = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const body = createCategorySchema.parse(await readJsonBody(req));
    const category = await createCategory(session.userId, assertUuid(id), { name: body.name });
    return NextResponse.json({ category }, { status: 201 });
  })(req);
