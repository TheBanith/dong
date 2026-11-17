import { describe, expect, it } from "vitest";

import {
  formatJalaliDate,
  gregorianToJalali,
  jalaaliMonthLength,
  jalaliToGregorian,
  jalaliWeekdayIndex,
} from "@/lib/jalali";

describe("gregorianToJalali / jalaliToGregorian", () => {
  it("converts the audit's reference date both ways", () => {
    expect(gregorianToJalali("2026-11-17")).toEqual({ jy: 1405, jm: 8, jd: 26 });
    expect(jalaliToGregorian(1405, 8, 26)).toBe("2026-11-17");
  });

  it("converts Nowruz", () => {
    expect(gregorianToJalali("2026-03-21")).toEqual({ jy: 1405, jm: 1, jd: 1 });
    expect(jalaliToGregorian(1405, 1, 1)).toBe("2026-03-21");
  });

  it("round-trips across a leap Esfand", () => {
    // 1403 is a leap year: Esfand has 30 days.
    expect(jalaliToGregorian(1403, 12, 30)).toBe("2025-03-20");
    expect(gregorianToJalali("2025-03-20")).toEqual({ jy: 1403, jm: 12, jd: 30 });
  });

  it("rejects malformed and impossible Gregorian dates", () => {
    expect(gregorianToJalali("17/11/2026")).toBeNull();
    expect(gregorianToJalali("2026-02-31")).toBeNull();
    expect(gregorianToJalali("")).toBeNull();
  });
});

describe("formatJalaliDate", () => {
  it("renders Jalali YYYY/MM/DD with Persian digits and zero padding", () => {
    expect(formatJalaliDate("2026-11-17")).toBe("۱۴۰۵/۰۸/۲۶");
    expect(formatJalaliDate("2026-03-21")).toBe("۱۴۰۵/۰۱/۰۱");
  });

  it("passes malformed input through unchanged", () => {
    expect(formatJalaliDate("not-a-date")).toBe("not-a-date");
  });
});

describe("jalaliWeekdayIndex", () => {
  it("uses the Persian week order (0 = شنبه … 6 = جمعه)", () => {
    // 2026-11-17 is a Tuesday → index 3.
    expect(jalaliWeekdayIndex(1405, 8, 26)).toBe(3);
    // 1405/08/23 is a Saturday → index 0; 1405/08/29 a Friday → index 6.
    expect(jalaliWeekdayIndex(1405, 8, 23)).toBe(0);
    expect(jalaliWeekdayIndex(1405, 8, 29)).toBe(6);
  });
});

describe("jalaaliMonthLength", () => {
  it("knows 31/30-day months and leap Esfand", () => {
    expect(jalaaliMonthLength(1405, 1)).toBe(31);
    expect(jalaaliMonthLength(1405, 7)).toBe(30);
    expect(jalaaliMonthLength(1403, 12)).toBe(30); // leap
    expect(jalaaliMonthLength(1404, 12)).toBe(29); // not leap
  });
});
