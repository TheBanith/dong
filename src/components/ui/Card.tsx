import type { HTMLAttributes } from "react";

/**
 * Shared card surface (Redesign R1): token surface color, border and
 * shadow, card radius. Padding stays with the caller (p-4 etc.), exactly
 * as the hand-rolled `rounded-lg border …` boxes did before.
 */
export default function Card({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-card border border-border bg-surface shadow-card ${className}`.trim()}
      {...props}
    />
  );
}
