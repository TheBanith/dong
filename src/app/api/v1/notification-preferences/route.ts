import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { requireSession } from "@/modules/auth/guard";
import {
  getNotificationPreferences,
  updateNotificationPreferences,
} from "@/modules/notifications/service";
import { preferencesBodySchema } from "@/modules/notifications/validation";

export const dynamic = "force-dynamic";

/** GET /api/v1/notification-preferences — effective prefs (defaults applied). */
export const GET = async (req: Request) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const result = await getNotificationPreferences(session.userId);
    return NextResponse.json(result, { status: 200 });
  })(req);

/** PUT /api/v1/notification-preferences — partial update, merge semantics. */
export const PUT = async (req: Request) =>
  apiHandler(async (req) => {
    const session = await requireSession(req);
    const body = preferencesBodySchema.parse(await readJsonBody(req));
    const result = await updateNotificationPreferences(session.userId, {
      inapp_enabled: body.inapp_enabled,
      email_enabled: body.email_enabled,
      inapp: body.inapp,
      email: body.email,
    });
    return NextResponse.json(result, { status: 200 });
  })(req);
