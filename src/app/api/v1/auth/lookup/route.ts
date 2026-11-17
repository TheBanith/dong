import { NextResponse } from "next/server";

import { apiHandler, clientIpKey, readJsonBody } from "@/lib/http";
import { enforceRateLimit, RATE_LIMITS } from "@/modules/auth/rate-limit";
import { lookupEmail } from "@/modules/auth/service";
import { lookupSchema } from "@/modules/auth/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/auth/lookup — router auth (DEC-2026-11-18-A): { email } →
 * { exists }. Email-existence is revealed BY DESIGN (Hadi's decision);
 * the strict per-IP limit (same as login) blunts bulk probing.
 */
export const POST = apiHandler(async (req, ctx) => {
  enforceRateLimit(
    `lookup:ip:${clientIpKey(ctx)}`,
    RATE_LIMITS.lookupPerIp.limit,
    RATE_LIMITS.lookupPerIp.windowMs,
  );
  const { email } = lookupSchema.parse(await readJsonBody(req));
  const result = await lookupEmail(email);
  return NextResponse.json(result, { status: 200 });
});
