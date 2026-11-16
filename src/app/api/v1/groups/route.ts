import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import { createGroup, listGroups } from "@/modules/groups/service";
import { createGroupSchema } from "@/modules/groups/validation";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups — create a group; the creator becomes its OWNER. */
export const POST = apiHandler(async (req) => {
  const session = await requireSession(req);
  const body = createGroupSchema.parse(await readJsonBody(req));
  const { group } = await createGroup(session.userId, {
    name: body.name,
    currencyCode: body.currency_id ?? body.currency_code,
  });
  return NextResponse.json({ group }, { status: 201 });
});

/** GET /api/v1/groups — only groups where the caller is an ACTIVE member. */
export const GET = apiHandler(async (req) => {
  const session = await requireSession(req);
  const groups = await listGroups(session.userId);
  return NextResponse.json({ groups }, { status: 200 });
});
