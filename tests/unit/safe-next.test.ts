import { describe, expect, it } from "vitest";

import { safeRelativeNext } from "@/lib/safe-next";

/**
 * Post-login `next` redirect sanitizer (seamless invite flow): only
 * same-origin absolute paths may survive; anything that a browser could
 * reinterpret as an off-origin URL must be rejected.
 */
describe("safeRelativeNext", () => {
  it("accepts ordinary same-origin paths", () => {
    expect(safeRelativeNext("/app")).toBe("/app");
    expect(safeRelativeNext("/")).toBe("/");
    expect(safeRelativeNext("/app/groups/123?tab=members")).toBe(
      "/app/groups/123?tab=members",
    );
  });

  it("accepts the accept-invite path with its token query", () => {
    expect(safeRelativeNext("/accept-invite?token=abc-DEF_123")).toBe(
      "/accept-invite?token=abc-DEF_123",
    );
  });

  it("rejects missing values", () => {
    expect(safeRelativeNext(null)).toBeNull();
    expect(safeRelativeNext(undefined)).toBeNull();
    expect(safeRelativeNext("")).toBeNull();
  });

  it("rejects absolute and protocol-relative URLs", () => {
    expect(safeRelativeNext("https://evil.example/app")).toBeNull();
    expect(safeRelativeNext("http://evil.example")).toBeNull();
    expect(safeRelativeNext("//evil.example/path")).toBeNull();
    expect(safeRelativeNext("///evil.example")).toBeNull();
  });

  it("rejects backslash tricks", () => {
    expect(safeRelativeNext("/\\evil.example")).toBeNull();
    expect(safeRelativeNext("\\/evil.example")).toBeNull();
    expect(safeRelativeNext("/app\\@evil.example")).toBeNull();
  });

  it("rejects non-paths and whitespace-bearing values", () => {
    expect(safeRelativeNext("app")).toBeNull();
    expect(safeRelativeNext("javascript:alert(1)")).toBeNull();
    expect(safeRelativeNext(" /app")).toBeNull();
    expect(safeRelativeNext("/app path")).toBeNull();
    expect(safeRelativeNext("/app\tpath")).toBeNull();
  });
});
