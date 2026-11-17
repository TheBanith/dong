/**
 * Sanitizes a post-auth `next` redirect target (seamless invite flow:
 * login must be able to hand the browser back to /accept-invite?token=…).
 *
 * Only same-origin absolute paths are allowed: the value must start with
 * exactly one "/" and contain no backslashes or whitespace/control
 * characters — "//host", "/\\host", absolute URLs and scheme tricks are
 * all rejected, so the result can never bounce the user off-origin.
 * Returns null when the value is missing or unsafe (caller falls back
 * to the default landing page).
 */
export function safeRelativeNext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/")) return null;
  if (raw.startsWith("//")) return null;
  if (/[\s\\]/.test(raw)) return null;
  return raw;
}
