import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { deleteGroup, getGroup, renameGroup } from "@/modules/groups/service";
import { assertUuid, updateGroupSchema } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/groups/{id} — group detail for an ACTIVE member. */
export const GET = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const { group } = await getGroup(session.userId, assertUuid(id));
    return NextResponse.json({ group }, { status: 200 });
  })(req);

/** PATCH /api/v1/groups/{id} — rename (Admin+). */
export const PATCH = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    const body = updateGroupSchema.parse(await readJsonBody(req));
    const group = await renameGroup(session.userId, assertUuid(id), { name: body.name });
    return NextResponse.json({ group }, { status: 200 });
  })(req);

/** DELETE /api/v1/groups/{id} — soft delete (Owner only). */
export const DELETE = async (req: Request, { params }: Params) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const { id } = await params;
    await deleteGroup(session.userId, assertUuid(id));
    return NextResponse.json({ ok: true }, { status: 200 });
  })(req);
