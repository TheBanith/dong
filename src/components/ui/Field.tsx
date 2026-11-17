import type { ReactNode } from "react";

/**
 * Field wrapper (Redesign R1): a <label> with a caption span, the control
 * as children, and an optional field-level error line — the structure the
 * forms previously hand-rolled as `<label className="flex flex-col gap-1">
 * <span>…</span><input/></label>`. The wrapping <label> keeps the same
 * implicit label/control association (and the same accessible name) as
 * before; `error` renders in the danger token under the control.
 */
export default function Field({
  label,
  error,
  fieldId,
  className = "",
  children,
}: {
  label: ReactNode;
  error?: string | null;
  /** Redesign R3: stable id used to scroll/focus the first errored field
   *  after a failed submit (see lib/field-errors). Rendered as
   *  `data-field-id` on the label. */
  fieldId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`.trim()} data-field-id={fieldId}>
      <span>{label}</span>
      {children}
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
    </label>
  );
}
