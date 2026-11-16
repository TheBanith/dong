import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { logger, newRequestId } from "@/lib/logger";
import { SESSION_COOKIE_NAME } from "@/modules/auth/sessions";

/**
 * Shared HTTP plumbing for API routes: request ids, the standard error
 * shape (plan §8), session-cookie read/write and JSON body parsing.
 */

export interface RequestContext {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export function requestContext(req: Request): RequestContext {
  const forwarded = req.headers.get("x-forwarded-for");
  return {
    requestId: req.headers.get("x-request-id") ?? newRequestId(),
    ipAddress: forwarded ? forwarded.split(",")[0].trim() : null,
    userAgent: req.headers.get("user-agent"),
  };
}

export function clientIpKey(ctx: RequestContext): string {
  return ctx.ipAddress ?? "unknown";
}

/** Wraps a handler so ApiError/ZodError/unknown errors map to the standard shape. */
export function apiHandler(
  fn: (req: Request, ctx: RequestContext) => Promise<NextResponse>,
): (req: Request) => Promise<NextResponse> {
  return async (req: Request) => {
    const ctx = requestContext(req);
    try {
      const res = await fn(req, ctx);
      res.headers.set("x-request-id", ctx.requestId);
      return res;
    } catch (err) {
      if (err instanceof ApiError) {
        const res = NextResponse.json(err.toBody(ctx.requestId), { status: err.status });
        if (err.headers) {
          for (const [k, v] of Object.entries(err.headers)) res.headers.set(k, v);
        }
        res.headers.set("x-request-id", ctx.requestId);
        return res;
      }
      if (err instanceof ZodError) {
        const fields: Record<string, string> = {};
        for (const issue of err.issues) {
          fields[issue.path.join(".") || "_"] = issue.message;
        }
        const apiErr = new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, fields);
        const res = NextResponse.json(apiErr.toBody(ctx.requestId), { status: 400 });
        res.headers.set("x-request-id", ctx.requestId);
        return res;
      }
      logger.withRequest(ctx.requestId).error("unhandled api error", {
        error: err instanceof Error ? err.message : String(err),
      });
      const apiErr = new ApiError("INTERNAL", t("errors.internal"), 500);
      const res = NextResponse.json(apiErr.toBody(ctx.requestId), { status: 500 });
      res.headers.set("x-request-id", ctx.requestId);
      return res;
    }
  };
}

export async function readJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400);
  }
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

export function setSessionCookie(res: NextResponse, rawToken: string, expiresAt: Date): void {
  res.cookies.set(SESSION_COOKIE_NAME, rawToken, sessionCookieOptions(expiresAt));
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
}

/** Reads the raw session token from a Cookie header value. */
export function sessionTokenFromCookieHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) {
      const value = rest.join("=");
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}
