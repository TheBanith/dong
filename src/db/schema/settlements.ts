import { bigint, date, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { groups } from "./groups";

/**
 * Phase 5 table (plan §7). The authoritative DDL is the hand-written SQL
 * in db/migrations/0004_phase5_settlements.sql (ADR-006) — composite FKs,
 * CHECKs, the immutability triggers and FORCE RLS policies live there;
 * this Drizzle schema mirrors the columns for typed queries. Keep in sync.
 *
 * Money is bigint Toman (constitution P1). A settlement records a real
 * payment from payer to receiver (ADR-003) and is IMMUTABLE (P3): the
 * only permitted change is the ACTIVE → VOIDED transition; correction is
 * void + a new settlement. No currency column — the group's currency is
 * inherited (financial-rules §10.1).
 */

export const SETTLEMENT_STATUSES = ["ACTIVE", "VOIDED"] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const settlements = pgTable(
  "settlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    payerMemberId: uuid("payer_member_id").notNull(),
    receiverMemberId: uuid("receiver_member_id").notNull(),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    settledOn: date("settled_on").notNull(),
    note: text("note"),
    createdByMemberId: uuid("created_by_member_id").notNull(),
    status: text("status", { enum: SETTLEMENT_STATUSES }).notNull().default("ACTIVE"),
    voidedByMemberId: uuid("voided_by_member_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("settlements_group_list_idx").on(
      table.groupId,
      table.settledOn,
      table.createdAt,
      table.id,
    ),
    index("settlements_payer_idx").on(table.groupId, table.payerMemberId),
    index("settlements_receiver_idx").on(table.groupId, table.receiverMemberId),
  ],
);
