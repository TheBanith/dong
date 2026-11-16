import { hash, verify } from "@node-rs/argon2";
import { z } from "zod";

/**
 * Password hashing (ADR-001): Argon2id via @node-rs/argon2.
 * Parameters follow the OWASP Password Storage Cheat Sheet for Argon2id:
 * memory 19 MiB (19456 KiB), time cost 2, parallelism 1, 32-byte output.
 */
export const ARGON2_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

/** Password policy (CLARIFY C2, confirmed 2026-11-16): minimum 8 characters. */
export const passwordSchema = z.string().min(8, "password_too_short").max(128, "password_too_long");

export async function hashPassword(password: string): Promise<string> {
  return hash(password, { ...ARGON2_OPTIONS });
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}
