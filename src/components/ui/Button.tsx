import type { ButtonHTMLAttributes } from "react";

/**
 * Shared button primitive (Redesign R1). Replaces the per-file `btn` /
 * `primaryBtn` constants that had drifted across ~8 files. Styling comes
 * only from design tokens (globals.css), so both themes are correct by
 * construction; visible focus comes from the global :focus-visible rule.
 *
 * `buttonClassName` is exported for the rare spots that must style a
 * <Link>/<a> as a button (e.g. the landing CTAs, the «ثبت هزینه» link).
 */

export type ButtonVariant = "primary" | "outline" | "outlineAccent" | "dangerOutline";
export type ButtonSize = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-control font-medium transition-colors disabled:pointer-events-none disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  /* Primary carries the کاشی crafted inlay (R5): brass edge hairline +
     inner hairline via the .btn-inlay box-shadow in globals.css. */
  primary: "btn-inlay bg-accent-strong text-on-accent hover:bg-accent-strong-hover",
  outline: "border border-border bg-surface text-foreground hover:bg-surface-raised",
  outlineAccent: "border border-accent bg-transparent text-accent hover:bg-accent-soft",
  dangerOutline: "border border-danger-border bg-transparent text-danger hover:bg-danger-soft",
};

const sizes: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-sm",
  md: "px-4 py-2",
  lg: "px-6 py-2.5",
};

export function buttonClassName({
  variant = "primary",
  size = "md",
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return `${base} ${variants[variant]} ${sizes[size]} ${className}`.trim();
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export default function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ButtonProps) {
  return <button className={buttonClassName({ variant, size, className })} {...props} />;
}
