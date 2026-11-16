import type { PoolClient } from "pg";

import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { MEMBER_COLUMNS, resolveMembership, type MemberRow } from "@/modules/groups/membership";

import { jalaliMonthRange, toJalaliDateString } from "./jalali";

/**
 * Reports service (RPT-1/RPT-2, Phase 9). A monthly report covers one
 * JALALI month, bucketed by `expense_date` (see ./jalali.ts for the
 * bucketing choice), over the group's NON-DELETED expenses. Like
 * balances (P4), a report is always computed from records — nothing is
 * stored. Amounts aggregate as text → BigInt → JSON numbers (the same
 * convention as the rest of the API; totals are capped far below 2^53).
 */

export interface MonthlyReportCategory {
  category_id: string | null;
  name: string | null;
  total_amount: number;
  expense_count: number;
}

export interface MonthlyReportMember {
  member_id: string;
  display_name: string;
  member_type: string;
  status: string;
  paid_total: number;
  share_total: number;
}

export interface MonthlyReport {
  group_id: string;
  /** Jalali year/month the report was requested for. */
  year: number;
  month: number;
  /** Inclusive Gregorian range the Jalali month maps to. */
  from: string;
  to: string;
  total_amount: number;
  expense_count: number;
  categories: MonthlyReportCategory[];
  members: MonthlyReportMember[];
}

interface SumRow {
  member_id: string;
  total: string;
}

async function rangedSumByMember(
  client: PoolClient,
  table: "expense_payers" | "expense_splits",
  column: "amount" | "share_amount",
  groupId: string,
  from: string,
  to: string,
): Promise<Map<string, bigint>> {
  const { rows } = await client.query<SumRow>(
    `SELECT child.member_id, COALESCE(SUM(child.${column}), 0)::text AS total
       FROM ${table} child
       JOIN expenses e ON e.id = child.expense_id AND e.group_id = child.group_id
      WHERE child.group_id = $1 AND e.deleted_at IS NULL
        AND e.expense_date >= $2 AND e.expense_date <= $3
      GROUP BY child.member_id`,
    [groupId, from, to],
  );
  return new Map(rows.map((r) => [r.member_id, BigInt(r.total)]));
}

/** GET /groups/{id}/reports/monthly?year=&month= — Jalali monthly report. */
export async function getMonthlyReport(
  userId: string,
  groupId: string,
  year: number,
  month: number,
): Promise<MonthlyReport> {
  const range = jalaliMonthRange(year, month);
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);

    const { rows: totals } = await client.query<{ count: string; total: string }>(
      `SELECT count(*)::text AS count, COALESCE(SUM(total_amount), 0)::text AS total
         FROM expenses
        WHERE group_id = $1 AND deleted_at IS NULL
          AND expense_date >= $2 AND expense_date <= $3`,
      [groupId, range.from, range.to],
    );

    const { rows: categoryRows } = await client.query<{
      category_id: string | null;
      name: string | null;
      total: string;
      count: string;
    }>(
      `SELECT e.category_id, c.name,
              COALESCE(SUM(e.total_amount), 0)::text AS total,
              count(*)::text AS count
         FROM expenses e
         LEFT JOIN categories c ON c.id = e.category_id AND c.group_id = e.group_id
        WHERE e.group_id = $1 AND e.deleted_at IS NULL
          AND e.expense_date >= $2 AND e.expense_date <= $3
        GROUP BY e.category_id, c.name
        ORDER BY SUM(e.total_amount) DESC, c.name ASC NULLS LAST`,
      [groupId, range.from, range.to],
    );

    const { rows: members } = await client.query<MemberRow>(
      `SELECT ${MEMBER_COLUMNS} FROM group_members WHERE group_id = $1 ORDER BY created_at ASC`,
      [groupId],
    );
    const [paidByMember, shareByMember] = await Promise.all([
      rangedSumByMember(client, "expense_payers", "amount", groupId, range.from, range.to),
      rangedSumByMember(client, "expense_splits", "share_amount", groupId, range.from, range.to),
    ]);

    return {
      group_id: groupId,
      year,
      month,
      from: range.from,
      to: range.to,
      total_amount: Number(BigInt(totals[0].total)),
      expense_count: Number(totals[0].count),
      categories: categoryRows.map((r) => ({
        category_id: r.category_id,
        name: r.name,
        total_amount: Number(BigInt(r.total)),
        expense_count: Number(r.count),
      })),
      members: members.map((m) => ({
        member_id: m.id,
        display_name: m.display_name,
        member_type: m.member_type,
        status: m.status,
        paid_total: Number(paidByMember.get(m.id) ?? 0n),
        share_total: Number(shareByMember.get(m.id) ?? 0n),
      })),
    };
  });
}

// --------------------------------------------------------------------- CSV

interface CsvExpenseRow {
  expense_date: string;
  description: string;
  category_name: string | null;
  total_amount: string;
  creator_name: string;
  payer_names: string[];
}

/** RFC-4180-style field escaping (quote when the value needs it). */
function csvField(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * GET /groups/{id}/reports/export.csv — one row per expense of the
 * Jalali month. The returned text STARTS with the UTF-8 BOM character
 * (U+FEFF → bytes EF BB BF) so Persian Excel opens it correctly
 * (RPT-2, test-plan scenario 9). Amounts are plain integers — no
 * thousand separators inside numeric fields.
 */
export async function buildMonthlyReportCsv(
  userId: string,
  groupId: string,
  year: number,
  month: number,
): Promise<{ filename: string; csv: string }> {
  const range = jalaliMonthRange(year, month);
  const csv = await withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const { rows } = await client.query<CsvExpenseRow>(
      `SELECT e.expense_date::text AS expense_date,
              e.description,
              cat.name AS category_name,
              e.total_amount::text AS total_amount,
              creator.display_name AS creator_name,
              COALESCE(
                array_agg(DISTINCT pm.display_name) FILTER (WHERE pm.id IS NOT NULL),
                '{}'
              ) AS payer_names
         FROM expenses e
         LEFT JOIN categories cat ON cat.id = e.category_id AND cat.group_id = e.group_id
         JOIN group_members creator
           ON creator.id = e.created_by_member_id AND creator.group_id = e.group_id
         LEFT JOIN expense_payers p ON p.expense_id = e.id AND p.group_id = e.group_id
         LEFT JOIN group_members pm ON pm.id = p.member_id AND pm.group_id = e.group_id
        WHERE e.group_id = $1 AND e.deleted_at IS NULL
          AND e.expense_date >= $2 AND e.expense_date <= $3
        GROUP BY e.id, cat.name, creator.display_name
        ORDER BY e.expense_date ASC, e.created_at ASC`,
      [groupId, range.from, range.to],
    );

    const header = [
      t("reports.date"),
      t("reports.description"),
      t("reports.category"),
      t("reports.payers"),
      t("reports.amount"),
      t("reports.creator"),
    ]
      .map(csvField)
      .join(",");
    const lines = rows.map((r) =>
      [
        toJalaliDateString(r.expense_date),
        r.description,
        r.category_name ?? t("reports.noCategory"),
        r.payer_names.join("، "),
        r.total_amount,
        r.creator_name,
      ]
        .map(csvField)
        .join(","),
    );
    return ["\uFEFF" + header, ...lines].join("\r\n") + "\r\n";
  });
  const filename = `dong-report-${year}-${String(month).padStart(2, "0")}.csv`;
  return { filename, csv };
}
