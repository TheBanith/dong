import { NextResponse } from "next/server";

import { pingDb } from "@/db";
import { logger, newRequestId } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * GET /api/health (plan §6 observability).
 * Returns 200 with service status and a Postgres ping result.
 */
export async function GET(): Promise<NextResponse> {
  const request_id = newRequestId();
  const dbUp = await pingDb();
  logger.withRequest(request_id).info("health check", { db: dbUp ? "up" : "down" });
  return NextResponse.json(
    {
      status: "ok",
      db: dbUp ? "up" : "down",
      time: new Date().toISOString(),
      request_id,
    },
    { status: 200, headers: { "x-request-id": request_id } },
  );
}
