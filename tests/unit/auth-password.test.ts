import { describe, expect, it } from "vitest";

import {
  ARGON2_OPTIONS,
  hashPassword,
  passwordSchema,
  verifyPassword,
} from "@/modules/auth/passwords";

describe("password policy (CLARIFY C2)", () => {
  it("rejects passwords shorter than 8 characters", () => {
    expect(passwordSchema.safeParse("1234567").success).toBe(false);
    expect(passwordSchema.safeParse("").success).toBe(false);
  });

  it("accepts passwords of 8+ characters", () => {
    expect(passwordSchema.safeParse("12345678").success).toBe(true);
    expect(passwordSchema.safeParse("a much longer passphrase").success).toBe(true);
  });
});

describe("Argon2id hashing (ADR-001)", () => {
  it("uses the documented OWASP parameters", () => {
    expect(ARGON2_OPTIONS).toMatchObject({ memoryCost: 19456, timeCost: 2, parallelism: 1 });
  });

  it("hashes and verifies round-trip; wrong password fails", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toContain("$argon2id$");
    expect(hash).toContain("m=19456,t=2,p=1");
    expect(hash).not.toContain("correct horse");
    await expect(verifyPassword(hash, "correct horse battery")).resolves.toBe(true);
    await expect(verifyPassword(hash, "wrong password")).resolves.toBe(false);
  });

  it("produces different hashes for the same password (salted)", async () => {
    const a = await hashPassword("same-password-1");
    const b = await hashPassword("same-password-1");
    expect(a).not.toBe(b);
  });
});
