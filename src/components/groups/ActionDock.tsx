"use client";

import { Plus } from "lucide-react";

import { Button } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";

/**
 * T3 «داک عملیات» — the Action Dock (DEC-2026-11-18-C, Hadi's pick from
 * the dong-totals-bar-activity-feed-previews artifact): a sticky dock
 * pinned to the bottom of the group page, always visible while
 * scrolling, holding the group's expense total, the caller's own share
 * total, and the primary «ثبت هزینه» action (which opens the ONE
 * AddExpenseDialog — this component is only its trigger surface).
 *
 * Totals arrive from the server (getGroupTotals SQL aggregates over
 * non-deleted expenses; settlements excluded) — no client-side money
 * math. Icons come from the real lucide-react library per Hadi's
 * instruction (no hand-drawn SVG paths).
 */
export default function ActionDock({
  groupTotal,
  myShare,
  onAdd,
}: {
  /** Integer Toman as a string (bigint-safe API shape). */
  groupTotal: string;
  myShare: string;
  onAdd: () => void;
}) {
  return (
    <div
      data-testid="action-dock"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 shadow-card backdrop-blur"
    >
      <div className="mx-auto flex w-full max-w-2xl items-center gap-4 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-5">
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-xs text-muted">{t("dock.groupTotal")}</span>
            <span className="font-semibold">
              {formatToman(BigInt(groupTotal))} {t("money.toman")}
            </span>
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-xs text-muted">{t("dock.myShare")}</span>
            <span className="font-semibold">
              {formatToman(BigInt(myShare))} {t("money.toman")}
            </span>
          </div>
        </div>
        <Button type="button" size="lg" className="shrink-0" onClick={onAdd}>
          <Plus className="size-5" aria-hidden="true" />
          {t("expenses.add")}
        </Button>
      </div>
    </div>
  );
}
