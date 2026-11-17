/**
 * Client-side carry for a pending group invitation across the register /
 * login detour, in the SAME browser (seamless invite flow).
 *
 * The preferred path is server-side: when registration starts from the
 * invite, the token is embedded in the registration email's completion
 * link and comes back as a page parameter. This localStorage copy is the
 * fallback for flows where the link parameter is absent (e.g. the user
 * wandered to /login on their own). Entries older than the invitation
 * TTL (7 days, GRP-4) are ignored, and the entry is cleared as soon as
 * it has been used or the invitation has been accepted.
 */
const STORAGE_KEY = "dong.pendingInvite";

/** Mirrors INVITATION_TTL_MS (members/invitations) — duplicated because
 *  that module is server-side and must not enter the client bundle. */
export const PENDING_INVITE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function serializePendingInvite(token: string, at: number): string {
  return JSON.stringify({ token, at });
}

/** Pure parse/validate half of readPendingInvite (unit-tested). */
export function parsePendingInvite(raw: string | null, now: number): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { token?: unknown; at?: unknown };
    if (typeof parsed.token !== "string" || parsed.token.length === 0) return null;
    if (typeof parsed.at !== "number") return null;
    if (now - parsed.at > PENDING_INVITE_MAX_AGE_MS) return null;
    return parsed.token;
  } catch {
    return null;
  }
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function rememberPendingInvite(token: string): void {
  try {
    storage()?.setItem(STORAGE_KEY, serializePendingInvite(token, Date.now()));
  } catch {
    // Storage unavailable (private mode, quota): the server-side carry
    // and the original invite link still work — degrade silently.
  }
}

export function readPendingInvite(): string | null {
  try {
    const store = storage();
    return store ? parsePendingInvite(store.getItem(STORAGE_KEY), Date.now()) : null;
  } catch {
    return null;
  }
}

export function clearPendingInvite(): void {
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    // See rememberPendingInvite.
  }
}

/** The canonical landing path for an invitation token. */
export function acceptInvitePath(token: string): string {
  return `/accept-invite?token=${encodeURIComponent(token)}`;
}
