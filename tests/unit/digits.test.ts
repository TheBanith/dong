import { describe, expect, it } from "vitest";

import { formatToman, normalizeDigits, toFaDigits } from "@/lib/digits";

describe("toFaDigits", () => {
  it("converts Latin digits to Persian digits", () => {
    expect(toFaDigits("0123456789")).toBe("۰۱۲۳۴۵۶۷۸۹");
    expect(toFaDigits(42)).toBe("۴۲");
  });

  it("leaves non-digits untouched", () => {
    expect(toFaDigits("دنگ")).toBe("دنگ");
  });
});

describe("normalizeDigits", () => {
  it("converts Persian digits to Latin", () => {
    expect(normalizeDigits("۱۲۳۴۵")).toBe("12345");
  });

  it("converts Arabic-Indic digits to Latin", () => {
    expect(normalizeDigits("١٢٣٤٥")).toBe("12345");
  });

  it("strips thousand separators and spaces", () => {
    expect(normalizeDigits("۱٬۲۳۴٬۵۶۷")).toBe("1234567");
    expect(normalizeDigits("1,234,567")).toBe("1234567");
  });
});

describe("formatToman", () => {
  it("groups thousands and renders Persian digits", () => {
    // The golden example total from docs/financial-rules.md §4.3.
    expect(formatToman(574040n)).toBe("۵۷۴٬۰۴۰");
  });

  it("handles zero and small values", () => {
    expect(formatToman(0n)).toBe("۰");
    expect(formatToman(999)).toBe("۹۹۹");
    expect(formatToman(1000)).toBe("۱٬۰۰۰");
  });
});
