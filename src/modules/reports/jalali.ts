import { isValidJalaaliDate, toGregorian, toJalaali } from "jalaali-js";

import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";

/**
 * Jalali (Shamsi) calendar helpers for reports (ADR-010: the Jalali
 * calendar lives in the presentation layer; storage stays Gregorian).
 * Conversion uses the maintained `jalaali-js` library.
 *
 * REPORT BUCKETING CHOICE (Phase 9): a monthly report buckets expenses
 * by `expense_date` — the DATE the expense is dated in — not by
 * `created_at`. The Jalali (year, month) a user asks for is converted to
 * the inclusive Gregorian date range covering that Jalali month, and
 * the range is applied to `expense_date`.
 */

export interface JalaliYearMonth {
  year: number;
  month: number;
}

export interface GregorianDateRange {
  /** Inclusive, YYYY-MM-DD. */
  from: string;
  /** Inclusive, YYYY-MM-DD. */
  to: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatGregorian(gy: number, gm: number, gd: number): string {
  return `${gy}-${pad2(gm)}-${pad2(gd)}`;
}

/** Validates a Jalali (year, month) pair; 400 VALIDATION_FAILED otherwise. */
export function assertValidJalaliYearMonth(year: number, month: number): void {
  const fields: Record<string, string> = {};
  if (!Number.isInteger(year) || year < 1300 || year > 1500) fields.year = "year_invalid";
  if (!Number.isInteger(month) || month < 1 || month > 12) fields.month = "month_invalid";
  if (Object.keys(fields).length === 0 && !isValidJalaaliDate(year, month, 1)) {
    fields.month = "month_invalid";
  }
  if (Object.keys(fields).length > 0) {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, fields);
  }
}

/** Inclusive Gregorian range covering one Jalali month. */
export function jalaliMonthRange(year: number, month: number): GregorianDateRange {
  assertValidJalaliYearMonth(year, month);
  const first = toGregorian(year, month, 1);
  const next = month === 12 ? toGregorian(year + 1, 1, 1) : toGregorian(year, month + 1, 1);
  const lastMs = Date.UTC(next.gy, next.gm - 1, next.gd) - 24 * 60 * 60 * 1000;
  const last = new Date(lastMs);
  return {
    from: formatGregorian(first.gy, first.gm, first.gd),
    to: formatGregorian(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate()),
  };
}

/** Jalali (year, month) containing a Gregorian YYYY-MM-DD date. */
export function jalaliYearMonthOf(gregorianDate: string): JalaliYearMonth {
  const [gy, gm, gd] = gregorianDate.split("-").map(Number);
  const j = toJalaali(gy, gm, gd);
  return { year: j.jy, month: j.jm };
}

/** Formats a Gregorian YYYY-MM-DD as a Jalali YYYY/MM/DD (Latin digits,
 *  so spreadsheet tools keep it as clean text). */
export function toJalaliDateString(gregorianDate: string): string {
  const [gy, gm, gd] = gregorianDate.split("-").map(Number);
  const j = toJalaali(gy, gm, gd);
  return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
}
