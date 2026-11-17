import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";

import { ADMIN_ROLES, isUniqueViolation, requireRole, resolveMembership } from "./membership";

/**
 * Categories (CAT-1..3): each group owns its category rows — the system
 * defaults are copied in at group creation, custom ones are added by
 * Admin+, and categories are only ever archived, never deleted.
 */

export interface PublicCategory {
  id: string;
  group_id: string;
  name: string;
  is_system: boolean;
  archived_at: string | null;
  created_at: string;
}

interface CategoryRow {
  id: string;
  group_id: string;
  name: string;
  is_system: boolean;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const CATEGORY_COLUMNS = "id, group_id, name, is_system, archived_at, created_at, updated_at";

function toPublicCategory(row: CategoryRow): PublicCategory {
  return {
    id: row.id,
    group_id: row.group_id,
    name: row.name,
    is_system: row.is_system,
    archived_at: row.archived_at ? row.archived_at.toISOString() : null,
    created_at: row.created_at.toISOString(),
  };
}

export async function listCategories(
  userId: string,
  groupId: string,
  opts: { includeArchived?: boolean } = {},
): Promise<PublicCategory[]> {
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS} FROM categories
        WHERE group_id = $1 AND ($2 OR archived_at IS NULL)
        ORDER BY is_system DESC, created_at ASC`,
      [groupId, opts.includeArchived ?? false],
    );
    return rows.map(toPublicCategory);
  });
}

export async function createCategory(
  userId: string,
  groupId: string,
  input: { name: string },
): Promise<PublicCategory> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    requireRole(member, ...ADMIN_ROLES);
    try {
      const { rows } = await client.query<CategoryRow>(
        `INSERT INTO categories (group_id, name, is_system)
         VALUES ($1, $2, false) RETURNING ${CATEGORY_COLUMNS}`,
        [groupId, input.name],
      );
      return toPublicCategory(rows[0]);
    } catch (err) {
      if (isUniqueViolation(err, "categories_group_name_unique")) {
        throw new ApiError("CATEGORY_NAME_TAKEN", t("errors.categoryNameTaken"), 409);
      }
      throw err;
    }
  });
}

/** Archive (Admin+). Composite scoping: the category must belong to THIS group. */
export async function archiveCategory(
  userId: string,
  groupId: string,
  categoryId: string,
): Promise<PublicCategory> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    requireRole(member, ...ADMIN_ROLES);
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS} FROM categories WHERE id = $1 AND group_id = $2`,
      [categoryId, groupId],
    );
    if (rows.length === 0) {
      throw new ApiError("CATEGORY_NOT_FOUND", t("errors.categoryNotFound"), 404);
    }
    if (rows[0].archived_at) return toPublicCategory(rows[0]); // idempotent
    const { rows: updated } = await client.query<CategoryRow>(
      `UPDATE categories SET archived_at = now(), updated_at = now()
        WHERE id = $1 AND group_id = $2 RETURNING ${CATEGORY_COLUMNS}`,
      [categoryId, groupId],
    );
    return toPublicCategory(updated[0]);
  });
}

/** Unarchive / restore (Admin+). Mirror of archiveCategory: same scoping,
 *  same idempotency — restoring an active category returns it unchanged. */
export async function unarchiveCategory(
  userId: string,
  groupId: string,
  categoryId: string,
): Promise<PublicCategory> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    requireRole(member, ...ADMIN_ROLES);
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS} FROM categories WHERE id = $1 AND group_id = $2`,
      [categoryId, groupId],
    );
    if (rows.length === 0) {
      throw new ApiError("CATEGORY_NOT_FOUND", t("errors.categoryNotFound"), 404);
    }
    if (!rows[0].archived_at) return toPublicCategory(rows[0]); // idempotent
    const { rows: updated } = await client.query<CategoryRow>(
      `UPDATE categories SET archived_at = NULL, updated_at = now()
        WHERE id = $1 AND group_id = $2 RETURNING ${CATEGORY_COLUMNS}`,
      [categoryId, groupId],
    );
    return toPublicCategory(updated[0]);
  });
}
