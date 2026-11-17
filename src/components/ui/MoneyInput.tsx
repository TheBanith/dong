import { formatMoneyInputValue, normalizeDigits } from "@/lib/digits";

import { Input, type InputProps } from "./Input";

/**
 * Money input (Redesign R3): an Input whose DISPLAYED value is grouped
 * Persian digits (۵۷۴٬۰۴۰) while the value handed to the parent stays the
 * raw digit string the API expects. Typing Persian/Arabic-Indic/Latin
 * digits all work — every change is normalised to a Latin digit string
 * (the same normalisation the server applies), so form state, parsing
 * and payloads are unchanged; only the rendering is formatted. Non-digit
 * input is passed through untouched so a typo stays visible for the
 * field-level validation to flag.
 */
export interface MoneyInputProps extends Omit<InputProps, "value" | "onChange" | "type"> {
  /** Raw digit string (as kept in form state / sent to the API). */
  value: string;
  /** Receives the normalised raw digit string on every change. */
  onChange: (rawValue: string) => void;
}

export function MoneyInput({ value, onChange, ...props }: MoneyInputProps) {
  return (
    <Input
      {...props}
      type="text"
      inputMode="numeric"
      value={formatMoneyInputValue(value)}
      onChange={(e) => onChange(normalizeDigits(e.target.value))}
    />
  );
}

export default MoneyInput;
