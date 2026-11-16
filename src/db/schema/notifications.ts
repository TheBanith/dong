import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { users } from "./auth";
import { groups } from "./groups";

/**
 * Phase 9 tables (plan §7). The authoritative DDL is the hand-written SQL
 * in db/migrations/0006_phase9_notifications.sql (ADR-006) — the type
 * CHECK, the self-scoped RLS policies, the fan-out INSERT policy and the
 * SECURITY DEFINER recipient helpers live there; this Drizzle schema
 * mirrors the columns for typed queries. Keep in sync.
 *
 * Preferences: two master switches (default true) plus per-type jsonb
 * toggle maps; a missing toggle falls back to the defaults applied in
 * src/modules/notifications (in-app ON for all types; email ON only for
 * EXPENSE_CREATED).
 */

export const NOTIFICATION_TYPES = [
  "EXPENSE_CREATED",
  "EXPENSE_UPDATED",
  "EXPENSE_DELETED",
  "SETTLEMENT_CREATED",
  "SETTLEMENT_VOIDED",
  "MEMBER_INVITED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    type: text("type", { enum: NOTIFICATION_TYPES }).notNull(),
    payload: jsonb("payload").notNull().default({}),
    isRead: boolean("is_read").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("notifications_user_unread_created_idx").on(table.userId, table.isRead, table.createdAt),
    index("notifications_user_created_idx").on(table.userId, table.createdAt, table.id),
  ],
);

export const notificationPreferences = pgTable("notification_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  inappEnabled: boolean("inapp_enabled").notNull().default(true),
  emailEnabled: boolean("email_enabled").notNull().default(true),
  inappToggles: jsonb("inapp_toggles").notNull().default({}),
  emailToggles: jsonb("email_toggles").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
