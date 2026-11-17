import type { HTMLAttributes } from "react";

/**
 * Shared badge/pill primitive (Redesign R1), replacing the identical
 * `badge` constant copy-pasted into the group page, expense detail and
 * SettlementPanel. Variants are semantic so status colors stay consistent
 * (and AA-contrasted) in both themes.
 */

export type BadgeVariant = "neutral" | "accent" | "success" | "danger" | "warning";

const variants: Record<BadgeVariant, string> = {
  neutral: "bg-surface-raised text-muted",
  accent: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success",
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: "xs" | "sm";
}

export default function Badge({
  variant = "neutral",
  size = "xs",
  className = "",
  ...props
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium ${size === "sm" ? "text-sm" : "text-xs"} ${variants[variant]} ${className}`.trim()}
      {...props}
    />
  );
}
