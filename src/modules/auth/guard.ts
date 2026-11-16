import { cookies } from "next/headers";

import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { sessionTokenFromCookieHeader } from "@/lib/http";

import { resolveSession, SESSION_COOKIE_NAME, type ResolvedSession } from "./sessions";

/** Auth guard for API routes: resolves the session cookie or throws 401. */
export async function requireSession(req: Request): Promise<ResolvedSession> {
  const raw = sessionTokenFromCookieHeader(req.headers.get("cookie"));
  if (!raw) throw new ApiError("UNAUTHENTICATED", t("errors.unauthenticated"), 401);
  const session = await resolveSession(raw);
  if (!session) throw new ApiError("UNAUTHENTICATED", t("errors.unauthenticated"), 401);
  return session;
}

/** Session resolution for server components/pages (next/headers cookies). */
export async function sessionFromCookies(): Promise<ResolvedSession | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;
  return resolveSession(raw);
}
