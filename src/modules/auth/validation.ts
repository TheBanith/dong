import { z } from "zod";

import { passwordSchema } from "./passwords";

/** Zod schemas at the API boundary (constitution P5, layer 1). */

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email("invalid_email"));

export const displayNameSchema = z.string().trim().min(1, "display_name_required").max(100);

export const registerRequestSchema = z.object({
  email: emailSchema,
});

export const registerCompleteSchema = z.object({
  token: z.string().min(10),
  display_name: displayNameSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password: passwordSchema,
});

/** Canonical email form used for storage and lookups. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
