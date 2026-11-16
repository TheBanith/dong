import { z } from "zod";

import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { emailSchema } from "@/modules/auth/validation";

/** Zod schemas at the API boundary for groups/members/categories (P5, layer 1). */

const groupNameSchema = z.string().trim().min(1, "group_name_required").max(100);
const memberDisplayNameSchema = z.string().trim().min(1, "display_name_required").max(100);
const categoryNameSchema = z.string().trim().min(1, "category_name_required").max(60);

export const createGroupSchema = z.object({
  name: groupNameSchema,
  // v1 is IRR-only; the field carries the currency code (currencies.code).
  currency_id: z.string().trim().min(1).max(10).optional(),
  currency_code: z.string().trim().min(1).max(10).optional(),
});

export const updateGroupSchema = z.object({
  name: groupNameSchema,
});

export const addGuestMemberSchema = z.object({
  display_name: memberDisplayNameSchema,
});

export const inviteMemberSchema = z.object({
  email: emailSchema,
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(10),
});

export const changeRoleSchema = z.object({
  role: z.enum(["OWNER", "ADMIN", "MEMBER"]),
});

export const transferOwnershipSchema = z.object({
  member_id: z.string().min(1),
});

export const createCategorySchema = z.object({
  name: categoryNameSchema,
});

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Path parameters must be UUIDs; anything else is a plain validation error
 *  (and, for group ids, indistinguishable from a non-existent group). */
export function assertUuid(value: string): string {
  if (!UUID_RE.test(value)) {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400);
  }
  return value;
}
