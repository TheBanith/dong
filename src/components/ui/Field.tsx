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
  className = "",
  children,
}: {
  label: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`.trim()}>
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
