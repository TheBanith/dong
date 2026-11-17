import { isValidJalaaliDate, jalaaliMonthLength, toGregorian, toJalaali } from "jalaali-js";

import { toFaDigits } from "./digits";

/**
 * Jalali (Shamsi) presentation helpers for the UI (Redesign R3).
 *
 * Storage and API payloads stay Gregorian ISO (YYYY-MM-DD) everywhere —
 * ADR-010 puts the Jalali calendar in the presentation layer only. The
 * server-side report module (src/modules/reports/jalali.ts) converts with
 * the same `jalaali-js` library for month bucketing and the CSV export
 * (which deliberately keeps Latin digits for spreadsheet tools); this
 * module is the UI counterpart: what the user SEES and PICKS is Jalali,
 * formatted with Persian digits per the digit policy.
 */

export interface JalaliParts {
  jy: number;
  jm: number;
  jd: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Gregorian ISO (YYYY-MM-DD) → Jalali parts; null for malformed input. */
export function gregorianToJalali(iso: string): JalaliParts | null {
  const m = ISO_RE.exec(iso);
  if (!m) return null;
  const gy = Number(m[1]);
  const gm = Number(m[2]);
  const gd = Number(m[3]);
  // Reject impossible Gregorian dates instead of letting the conversion
  // silently roll them over (e.g. 2026-02-31).
  const probe = new Date(Date.UTC(gy, gm - 1, gd));
  if (
    probe.getUTCFullYear() !== gy ||
    probe.getUTCMonth() !== gm - 1 ||
    probe.getUTCDate() !== gd
  ) {
    return null;
  }
  return toJalaali(gy, gm, gd);
}

/** Jalali parts → Gregorian ISO (YYYY-MM-DD). Assumes a valid Jalali date. */
export function jalaliToGregorian(jy: number, jm: number, jd: number): string {
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return `${gy}-${pad2(gm)}-${pad2(gd)}`;
}

/**
 * THE shared UI date display: Gregorian ISO → Jalali YYYY/MM/DD with
 * Persian digits (e.g. 2026-11-17 → ۱۴۰۵/۰۸/۲۶). Malformed input is
 * returned unchanged so a data problem stays visible rather than hidden.
 */
export function formatJalaliDate(iso: string): string {
  const j = gregorianToJalali(iso);
  if (!j) return iso;
  return toFaDigits(`${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`);
}

/**
 * Full timestamp display for instants (notification timestamps):
 * Jalali date + Tehran wall-clock time with Persian digits, e.g.
 * «۲۶ آبان ۱۴۰۵، ۱۷:۵۶». The fa-IR Intl formatter IS the Jalali
 * rendering (the platform calendar), centralised here (Redesign R4) so
 * every UI timestamp comes from this module; output is identical to
 * the formatter components previously hand-rolled inline.
 */
export function formatJalaliDateTime(iso: string): string {
  return new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Tehran",
  }).format(new Date(iso));
}

/**
 * Weekday index in the Persian week (0 = شنبه … 6 = جمعه) for a Jalali
 * date — the column order of the date-picker grid.
 */
export function jalaliWeekdayIndex(jy: number, jm: number, jd: number): number {
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  const utcDay = new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay(); // 0 = Sunday … 6 = Saturday
  return (utcDay + 1) % 7; // Saturday → 0, Sunday → 1, …, Friday → 6
}

export { isValidJalaaliDate, jalaaliMonthLength };
