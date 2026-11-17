/**
 * Digit helpers for the Persian-first UI (constitution P7).
 *
 * Display uses Persian digits; input accepts Persian (۰-۹), Arabic-Indic
 * (٠-٩) and Latin (0-9) digits. Parsing of *money* itself does not live
 * here — money is integer Toman (bigint) and all money math happens only
 * in src/modules/finance (constitution P1). These helpers are purely for
 * presentation and input normalisation.
 */

const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"] as const;
const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"] as const;

/** Convert Latin digits in a string to Persian digits. */
export function toFaDigits(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
}

/** Normalise Persian/Arabic-Indic digits (and thousand separators) to a Latin-digit string. */
export function normalizeDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const fa = (FA_DIGITS as readonly string[]).indexOf(ch);
    if (fa >= 0) {
      out += String(fa);
      continue;
    }
    const ar = (AR_DIGITS as readonly string[]).indexOf(ch);
    if (ar >= 0) {
      out += String(ar);
      continue;
    }
    out += ch;
  }
  // Strip thousand separators (Latin comma, Arabic ٬) and spaces/ZWNJ used as grouping.
  return out.replace(/[,٬\s‌]/g, "");
}

/**
 * Format an integer Toman amount for display: thousands grouped, Persian digits.
 * Accepts bigint so it can be used directly with finance-module values.
 */
export function formatToman(amount: bigint | number): string {
  const raw = typeof amount === "bigint" ? amount.toString() : Math.trunc(amount).toString();
  const negative = raw.startsWith("-");
  const digits = negative ? raw.slice(1) : raw;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
  return toFaDigits((negative ? "-" : "") + grouped);
}

/**
 * Formats a money input's raw value for display WHILE TYPING (Redesign
 * R3): a pure digit string (after normalisation) becomes grouped Persian
 * digits, so 574040 reads as ۵۷۴٬۰۴۰ in the field itself. Anything else —
 * a typo in progress, a stray character — is shown verbatim so the user
 * sees exactly what they typed and can fix it; validation lives elsewhere.
 */
export function formatMoneyInputValue(raw: string): string {
  const normalized = normalizeDigits(raw);
  if (normalized === "") return "";
  if (!/^\d+$/.test(normalized)) return raw;
  return formatToman(BigInt(normalized));
}
