/**
 * Finance-module errors. Codes are the STABLE codes of
 * docs/financial-rules.md §11 (plus a small number of structural codes for
 * malformed split requests, documented in specs/003-simple-expenses/plan.md).
 * The finance module is pure and transport-free: services catch FinanceError
 * and map `code` to an HTTP response.
 */
export type FinanceErrorCode =
  | "AMOUNT_NOT_ALLOWED"
  | "SUM_MISMATCH"
  | "PERCENT_SUM_INVALID"
  | "ITEMIZED_NOT_IMPLEMENTED"
  | "INVALID_WEIGHTS"
  | "INVALID_AMOUNT"
  | "EMPTY_PARTICIPANTS"
  | "DUPLICATE_MEMBER"
  // Itemized pipeline (feature 006, financial-rules §4).
  | "EMPTY_ITEMS"
  | "INVALID_ADJUSTMENT"
  | "DUPLICATE_ADJUSTMENT"
  | "DISCOUNT_EXCEEDS_SUBTOTAL"
  | "NEGATIVE_NET_SHARE";

export class FinanceError extends Error {
  readonly code: FinanceErrorCode;

  constructor(code: FinanceErrorCode, message: string) {
    super(message);
    this.name = "FinanceError";
    this.code = code;
  }
}
