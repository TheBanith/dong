import { t } from "@/i18n";

/**
 * Field-level error plumbing for forms (Redesign R3).
 *
 * The API error shape already carries `fields`: a map of body-path →
 * machine code (e.g. `total_amount` → `amount_invalid`, from the Zod
 * layer, or `expense_date` → `expense_date_too_far_in_future` from a
 * domain ApiError). Forms translate those paths to their own field ids,
 * and codes to user-facing Persian through this helper: a known code
 * resolves via the `fieldErrors.*` i18n section; anything unknown falls
 * back to a generic per-field message (the API's top-level `message`
 * still covers the summary).
 */
export function fieldErrorMessage(code: string): string {
  const key = `fieldErrors.${code}`;
  const message = t(key);
  return message === key ? t("fieldErrors.invalid") : message;
}

/**
 * Scrolls the first field (in DOM order) whose `data-field-id` is in
 * `fieldIds` into view and focuses its first focusable control — after a
 * failed submit the user lands on the first thing to fix, not on a red
 * line at the bottom of a multi-screen form.
 */
export function focusFirstFieldError(
  container: HTMLElement | null,
  fieldIds: Iterable<string>,
): void {
  if (!container) return;
  const wanted = new Set(fieldIds);
  if (wanted.size === 0) return;
  for (const el of container.querySelectorAll<HTMLElement>("[data-field-id]")) {
    if (el.dataset.fieldId && wanted.has(el.dataset.fieldId)) {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.querySelector<HTMLElement>("input, select, textarea, button")?.focus({
        preventScroll: true,
      });
      return;
    }
  }
}
