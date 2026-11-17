import { describe, expect, it } from "vitest";

import {
  PENDING_INVITE_MAX_AGE_MS,
  parsePendingInvite,
  serializePendingInvite,
} from "@/lib/pending-invite";

/**
 * Browser-side pending-invite carry (seamless invite flow): the stored
 * value is untrusted (any script could have written it), so parsing must
 * be strict about shape and freshness (invitation TTL = 7 days).
 */
describe("pending invite storage codec", () => {
  const NOW = 1_800_000_000_000;

  it("round-trips a fresh token", () => {
    const raw = serializePendingInvite("tok-123", NOW - 1000);
    expect(parsePendingInvite(raw, NOW)).toBe("tok-123");
  });

  it("accepts an entry exactly at the TTL boundary", () => {
    const raw = serializePendingInvite("tok-123", NOW - PENDING_INVITE_MAX_AGE_MS);
    expect(parsePendingInvite(raw, NOW)).toBe("tok-123");
  });

  it("rejects entries older than the invitation TTL", () => {
    const raw = serializePendingInvite("tok-123", NOW - PENDING_INVITE_MAX_AGE_MS - 1);
    expect(parsePendingInvite(raw, NOW)).toBeNull();
  });

  it("rejects null, malformed JSON and wrong shapes", () => {
    expect(parsePendingInvite(null, NOW)).toBeNull();
    expect(parsePendingInvite("not json", NOW)).toBeNull();
    expect(parsePendingInvite("{}", NOW)).toBeNull();
    expect(parsePendingInvite(JSON.stringify({ token: "x" }), NOW)).toBeNull();
    expect(parsePendingInvite(JSON.stringify({ at: NOW }), NOW)).toBeNull();
    expect(parsePendingInvite(JSON.stringify({ token: "", at: NOW }), NOW)).toBeNull();
    expect(parsePendingInvite(JSON.stringify({ token: 42, at: NOW }), NOW)).toBeNull();
    expect(parsePendingInvite(JSON.stringify({ token: "x", at: "now" }), NOW)).toBeNull();
  });
});
