import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { categories, groups } from "./groups";

/**
 * Phase 3 tables (plan §7). The authoritative DDL is the hand-written SQL in
 * db/migrations/0003_phase3_expenses.sql (ADR-006) — composite FKs, CHECKs,
 * the deferred sum constraint triggers and FORCE RLS policies live there;
 * this Drizzle schema mirrors the columns for typed queries. Keep in sync.
 *
 * Money is bigint Toman (constitution P1). Expenses are soft-deleted only
 * (status active|deleted); expense_versions is the append-only full-content
 * history (constitution P3).
 */

export const SPLIT_METHODS = ["EQUAL", "SHARES", "PERCENT", "EXACT", "ITEMIZED"] as const;
export type SplitMethod = (typeof SPLIT_METHODS)[number];

export const EXPENSE_STATUSES = ["active", "deleted"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_CHANGE_TYPES = ["CREATE", "UPDATE", "DELETE"] as const;
export type ExpenseChangeType = (typeof EXPENSE_CHANGE_TYPES)[number];

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    createdByMemberId: uuid("created_by_member_id").notNull(),
    description: text("description").notNull(),
    totalAmount: bigint("total_amount", { mode: "bigint" }).notNull(),
    splitMethod: text("split_method", { enum: SPLIT_METHODS }).notNull(),
    expenseDate: date("expense_date").notNull(),
    categoryId: uuid("category_id").references(() => categories.id),
    note: text("note"),
    currentVersion: integer("current_version").notNull().default(1),
    status: text("status", { enum: EXPENSE_STATUSES }).notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedByMemberId: uuid("deleted_by_member_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("expenses_group_list_idx").on(
      table.groupId,
      table.expenseDate,
      table.createdAt,
      table.id,
    ),
    index("expenses_creator_idx").on(table.createdByMemberId),
  ],
);

export const expensePayers = pgTable(
  "expense_payers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expenseId: uuid("expense_id")
      .notNull()
      .references(() => expenses.id),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    memberId: uuid("member_id").notNull(),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("expense_payers_expense_member_unique").on(table.expenseId, table.memberId),
    index("expense_payers_expense_idx").on(table.expenseId),
    index("expense_payers_member_idx").on(table.groupId, table.memberId),
  ],
);

export const expenseSplits = pgTable(
  "expense_splits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expenseId: uuid("expense_id")
      .notNull()
      .references(() => expenses.id),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    memberId: uuid("member_id").notNull(),
    shareAmount: bigint("share_amount", { mode: "bigint" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("expense_splits_expense_member_unique").on(table.expenseId, table.memberId),
    index("expense_splits_expense_idx").on(table.expenseId),
    index("expense_splits_member_idx").on(table.groupId, table.memberId),
  ],
);

/** Append-only full-content history; snapshot amounts are strings (bigint-safe JSON). */
export const expenseVersions = pgTable(
  "expense_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expenseId: uuid("expense_id")
      .notNull()
      .references(() => expenses.id),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    versionNumber: integer("version_number").notNull(),
    changeType: text("change_type", { enum: EXPENSE_CHANGE_TYPES }).notNull(),
    snapshot: jsonb("snapshot").notNull(),
    editedByMemberId: uuid("edited_by_member_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("expense_versions_expense_version_unique").on(table.expenseId, table.versionNumber),
    index("expense_versions_expense_idx").on(table.expenseId, table.versionNumber),
  ],
);
