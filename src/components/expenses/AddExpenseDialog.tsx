"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import ActionDock from "@/components/groups/ActionDock";
import { Button, Dialog, IconPlus } from "@/components/ui";
import { t } from "@/i18n";

import ExpenseForm, { type ExpenseFormCategory, type ExpenseFormMember } from "./ExpenseForm";

/**
 * Add-expense modal host (Fixes 2026-11-17; trigger moved to the T3
 * Action Dock in DEC-2026-11-18-C): the «ثبت هزینه» trigger — the
 * sticky bottom dock on the group page, or the plain button where no
 * dock totals are passed — opens the ONE ExpenseForm inside a Dialog. On success
 * the form calls back here: the modal closes and router.refresh()
 * re-renders the server page, so the new expense is already in the list
 * behind the closing dialog. The form is mounted only while the dialog
 * is open, so every open starts from a clean form.
 *
 * Other triggers (the expenses tab's EmptyState CTA) open the same
 * dialog by dispatching OPEN_ADD_EXPENSE_EVENT on window — the host is
 * the single owner of the open state.
 */
export const OPEN_ADD_EXPENSE_EVENT = "dong:open-add-expense";

export interface AddExpenseDialogProps {
  groupId: string;
  members: ExpenseFormMember[];
  categories: ExpenseFormCategory[];
  myMemberId: string;
  today: string;
  /**
   * T3 Action Dock (DEC-2026-11-18-C): when totals are passed, the
   * trigger is the sticky bottom ActionDock (totals + «ثبت هزینه»)
   * instead of the old mid-page button — the dock is now the primary
   * add-expense entry point. The dialog itself is unchanged.
   */
  dockTotals?: { groupTotal: string; myShare: string };
}

export default function AddExpenseDialog({
  groupId,
  members,
  categories,
  myMemberId,
  today,
  dockTotals,
}: AddExpenseDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpenRequest = () => setOpen(true);
    window.addEventListener(OPEN_ADD_EXPENSE_EVENT, onOpenRequest);
    return () => window.removeEventListener(OPEN_ADD_EXPENSE_EVENT, onOpenRequest);
  }, []);

  const onSuccess = useCallback(() => {
    setOpen(false);
    router.refresh();
  }, [router]);

  return (
    <>
      {dockTotals ? (
        <ActionDock
          groupTotal={dockTotals.groupTotal}
          myShare={dockTotals.myShare}
          onAdd={() => setOpen(true)}
        />
      ) : (
        <Button type="button" size="lg" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
          <IconPlus className="size-5" />
          {t("expenses.add")}
        </Button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title={t("expenses.add")}>
        {open ? (
          <ExpenseForm
            groupId={groupId}
            members={members}
            categories={categories}
            myMemberId={myMemberId}
            today={today}
            onSuccess={onSuccess}
          />
        ) : null}
      </Dialog>
    </>
  );
}

/** EmptyState CTA («ثبت اولین هزینه»): asks the page's AddExpenseDialog
 *  host to open — same modal, no second form, no anchor scrolling. */
export function AddExpenseCta() {
  return (
    <Button
      type="button"
      size="sm"
      onClick={() => window.dispatchEvent(new Event(OPEN_ADD_EXPENSE_EVENT))}
    >
      <IconPlus className="size-4" />
      {t("expenses.addFirst")}
    </Button>
  );
}
