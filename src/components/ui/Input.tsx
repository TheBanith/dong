import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";

/**
 * Shared text-input / select primitives (Redesign R1). They replace the
 * per-file `inputCls` constants. Token-based colors give correct dark-mode
 * background, border, text and placeholder in both themes; `invalid`
 * switches the border (and aria-invalid) for field-level errors.
 */

const controlBase =
  "rounded-control border border-border bg-input px-3 py-2 text-foreground placeholder:text-faint transition-colors disabled:opacity-50";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export function Input({ invalid = false, className = "", ...props }: InputProps) {
  return (
    <input
      className={`${controlBase} ${invalid ? "border-danger" : ""} ${className}`.trim()}
      aria-invalid={invalid || undefined}
      {...props}
    />
  );
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export function Select({ invalid = false, className = "", children, ...props }: SelectProps) {
  return (
    <select
      className={`${controlBase} ${invalid ? "border-danger" : ""} ${className}`.trim()}
      aria-invalid={invalid || undefined}
      {...props}
    >
      {children}
    </select>
  );
}

export default Input;
