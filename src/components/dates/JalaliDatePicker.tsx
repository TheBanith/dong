"use client";

import { useEffect, useRef, useState } from "react";

import { t } from "@/i18n";
import { toFaDigits } from "@/lib/digits";
import {
  formatJalaliDate,
  gregorianToJalali,
  isValidJalaaliDate,
  jalaaliMonthLength,
  jalaliToGregorian,
  jalaliWeekdayIndex,
  type JalaliParts,
} from "@/lib/jalali";

/**
 * Jalali date picker (Redesign R3): a calendar popover in which the user
 * sees and picks purely Jalali — Persian month/weekday names, Persian
 * digits, the Persian week (شنبه first). The component's value/onChange
 * speak Gregorian ISO (YYYY-MM-DD) so API payloads, form state and the
 * server rules are untouched; conversion happens only at this boundary
 * (jalaali-js, via lib/jalali).
 *
 * `maxDate` (Gregorian ISO) disables later days — the expense form passes
 * Tehran today + 1 (rule C3), the settlement form passes today; the
 * server still enforces both. Days are never disabled in the past:
 * backdating an expense is legitimate.
 */
export interface JalaliDatePickerProps {
  /** Gregorian ISO (YYYY-MM-DD), or "" when unset. */
  value: string;
  onChange: (iso: string) => void;
  /** Gregorian ISO of Tehran "today" (for the today highlight/shortcut). */
  today: string;
  /** Gregorian ISO; days after it are not selectable. */
  maxDate?: string;
  invalid?: boolean;
  /** Extra classes for the trigger (sizing, e.g. "w-full text-sm"). */
  className?: string;
}

const triggerBase =
  "flex w-full items-center justify-between gap-2 rounded-control border border-border bg-input px-3 py-2 text-foreground transition-colors";

export default function JalaliDatePicker({
  value,
  onChange,
  today,
  maxDate,
  invalid = false,
  className = "",
}: JalaliDatePickerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = value ? gregorianToJalali(value) : null;
  const todayParts = gregorianToJalali(today);
  const [view, setView] = useState<JalaliParts>(
    () => selected ?? todayParts ?? { jy: 1405, jm: 1, jd: 1 },
  );

  // Close on outside click / Escape while the popover is open.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function toggle() {
    if (!open) {
      // Re-centre the calendar on the current selection (or today).
      setView(selected ?? todayParts ?? view);
    }
    setOpen((o) => !o);
  }

  function moveMonth(delta: number) {
    setView((v) => {
      const total = v.jy * 12 + (v.jm - 1) + delta;
      return { jy: Math.floor(total / 12), jm: (total % 12) + 1, jd: 1 };
    });
  }

  function pick(jy: number, jm: number, jd: number) {
    onChange(jalaliToGregorian(jy, jm, jd));
    setOpen(false);
  }

  const daysInMonth = jalaaliMonthLength(view.jy, view.jm);
  const firstWeekday = jalaliWeekdayIndex(view.jy, view.jm, 1);
  const todayIso = todayParts
    ? jalaliToGregorian(todayParts.jy, todayParts.jm, todayParts.jd)
    : null;
  const todayDisabled = maxDate !== undefined && today > maxDate;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`${triggerBase} ${invalid ? "border-danger" : ""} ${className}`.trim()}
      >
        <span>{value ? formatJalaliDate(value) : t("dates.select")}</span>
        <span aria-hidden className="text-faint">
          ▾
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={t("dates.select")}
          className="absolute z-20 mt-2 w-72 max-w-[calc(100vw-3rem)] rounded-card border border-border bg-surface p-3 shadow-card"
        >
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => moveMonth(-1)}
              aria-label={t("dates.prevMonth")}
              className="rounded-control px-2 py-1 text-lg leading-none text-muted hover:bg-surface-raised"
            >
              ›
            </button>
            <span className="font-semibold">
              {t(`reports.months.${view.jm}`)} {toFaDigits(view.jy)}
            </span>
            <button
              type="button"
              onClick={() => moveMonth(1)}
              aria-label={t("dates.nextMonth")}
              className="rounded-control px-2 py-1 text-lg leading-none text-muted hover:bg-surface-raised"
            >
              ‹
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-[11px] text-faint">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <span key={i} className="py-1">
                {t(`dates.weekdays.${i}`)}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: firstWeekday }, (_, i) => (
              <span key={`blank-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
              const iso = jalaliToGregorian(view.jy, view.jm, day);
              const isSelected =
                selected !== null &&
                selected.jy === view.jy &&
                selected.jm === view.jm &&
                selected.jd === day;
              const isToday = todayIso === iso;
              const disabled =
                (maxDate !== undefined && iso > maxDate) ||
                !isValidJalaaliDate(view.jy, view.jm, day);
              return (
                <button
                  key={day}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSelected}
                  onClick={() => pick(view.jy, view.jm, day)}
                  className={`aspect-square rounded-control text-sm transition-colors disabled:opacity-40 ${
                    isSelected
                      ? "bg-accent-strong font-semibold text-on-accent"
                      : isToday
                        ? "border border-accent font-medium text-accent hover:bg-accent-soft"
                        : "hover:bg-surface-raised"
                  }`}
                >
                  {toFaDigits(day)}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex justify-start border-t border-border pt-2">
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => {
                if (todayParts) pick(todayParts.jy, todayParts.jm, todayParts.jd);
              }}
              className="rounded-control px-2 py-1 text-sm text-accent hover:bg-accent-soft disabled:opacity-40"
            >
              {t("dates.today")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
