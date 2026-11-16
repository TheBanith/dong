import { NextResponse } from "next/server";

import { apiHandler, readJsonBody } from "@/lib/http";
import { resetPassword } from "@/modules/auth/service";
import { resetPasswordSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/password/reset — token + new password; revokes all sessions. */
export const POST = apiHandler(async (req) => {
  const body = resetPasswordSchema.parse(await readJsonBody(req));
  await resetPassword({ token: body.token, password: body.password });
  return NextResponse.json({ ok: true }, { status: 200 });
});
