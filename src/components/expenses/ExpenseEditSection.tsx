"use client";

import { useState } from "react";

import { Button } from "@/components/ui";
import { t } from "@/i18n";

import { DeleteExpenseButton } from "./ExpenseActions";
import ExpenseForm, {
  type ExpenseFormCategory,
  type ExpenseFormInitial,
  type ExpenseFormMember,
} from "./ExpenseForm";

/**
 * Expense detail view/edit separation (Redesign R3): the detail page is
 * view-first — fields, payers, splits, breakdown, version history — and
 * the edit form is revealed only by the «ویرایش هزینه» action (same
 * permission as before: creator or Admin+, enforced by the page passing
 * this component at all, and again by the API). «لغو» closes the form
 * without changes: the form unmounts, so its local state is discarded.
 * Soft-delete sits next to the edit action, as before.
 */
export default function ExpenseEditSection({
  groupId,
  members,
  categories,
  myMemberId,
  today,
  expenseId,
  currentVersion,
  initial,
}: {
  groupId: string;
  members: ExpenseFormMember[];
  categories: ExpenseFormCategory[];
  myMemberId: string;
  today: string;
  expenseId: string;
  currentVersion: number;
  initial: ExpenseFormInitial;
}) {
  const [open, setOpen] = useState(false);
  const [seenVersion, setSeenVersion] = useState(currentVersion);

  // A successful save soft-navigates back to this same page with the
  // version bumped; this section stays mounted across that navigation,
  // so close back to view mode when the version changes (render-phase
  // state adjustment).
  if (seenVersion !== currentVersion) {
    setSeenVersion(currentVersion);
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => setOpen(true)}>
          {t("expenses.edit")}
        </Button>
        <DeleteExpenseButton groupId={groupId} expenseId={expenseId} />
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("expenses.edit")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <DeleteExpenseButton groupId={groupId} expenseId={expenseId} />
        </div>
      </div>
      <ExpenseForm
        groupId={groupId}
        members={members}
        categories={categories}
        myMemberId={myMemberId}
        today={today}
        expenseId={expenseId}
        currentVersion={currentVersion}
        initial={initial}
      />
    </section>
  );
}
