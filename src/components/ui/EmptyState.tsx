import type { ReactNode } from "react";

import { IconInbox } from "./icons";

/**
 * Designed empty state (Redesign R4), replacing the bare grey sentences
 * («هنوز هزینه‌ای ثبت نشده است» as a lone <p>): a dashed card with an
 * icon mark in a soft circle, a title, a one-line hint and an optional
 * call-to-action. Copy stays in i18n at the call site; this primitive
 * owns only the shape.
 */
export default function EmptyState({
  icon,
  motif,
  title,
  hint,
  action,
  className = "",
}: {
  /** Icon element (from ui/icons); defaults to the inbox mark. */
  icon?: ReactNode;
  /** Decorative motif (R5: the Shamsa medallion) shown instead of the
   *  icon medallion when provided. */
  motif?: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center gap-2 rounded-card border border-dashed border-border bg-surface px-4 py-8 text-center ${className}`.trim()}
    >
      {motif ? (
        <span aria-hidden className="flex items-center justify-center">
          {motif}
        </span>
      ) : (
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-raised text-muted">
          {icon ?? <IconInbox className="size-6" />}
        </span>
      )}
      <p className="font-medium">{title}</p>
      {hint ? <p className="max-w-sm text-sm text-muted">{hint}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
