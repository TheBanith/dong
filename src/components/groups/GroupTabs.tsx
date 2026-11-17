"use client";

import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";

import {
  Button,
  buttonClassName,
  IconExchange,
  IconPlus,
  IconReceipt,
  IconScale,
  IconTag,
  IconUsers,
  type IconProps,
} from "@/components/ui";
import { t } from "@/i18n";

import {
  GROUP_TABS,
  GroupTabsContext,
  type GroupTabKey,
  type SettlementPrefill,
} from "./group-tabs-context";

const TAB_LABELS: Record<GroupTabKey, string> = {
  expenses: t("expenses.title"),
  balances: t("balances.title"),
  settlements: t("settlements.title"),
  members: t("members.title"),
  categories: t("categories.title"),
};

/** Redesign R4: one stroke icon per tab (decorative — the label text
 *  remains the accessible name). */
const TAB_ICONS: Record<GroupTabKey, ComponentType<IconProps>> = {
  expenses: IconReceipt,
  balances: IconScale,
  settlements: IconExchange,
  members: IconUsers,
  categories: IconTag,
};

function tabFromUrl(): GroupTabKey {
  const param = new URLSearchParams(window.location.search).get("tab");
  return (GROUP_TABS as readonly string[]).includes(param ?? "")
    ? (param as GroupTabKey)
    : "expenses";
}

/**
 * Group page tab shell (Redesign R2): replaces the pre-R2 mega-scroll
 * (six sections, ~4 phone screens) with five tabs — هزینه‌ها (default) ·
 * بالانس‌ها · تسویه‌ها · اعضا · دسته‌بندی‌ها. Only the active panel is
 * mounted. The active tab is mirrored to ?tab=… via the History API so
 * deep links and the browser back/forward buttons work; the server
 * renders the tab named by the query (no-param = هزینه‌ها).
 *
 * A sticky bottom bar carries the primary «ثبت هزینه» action: it switches
 * to the expenses tab and scrolls/focuses to the add-expense form
 * (#add-expense) — the one form, never a duplicate.
 */
export default function GroupTabs({
  initialTab,
  panels,
}: {
  initialTab: GroupTabKey;
  panels: Record<GroupTabKey, ReactNode>;
}) {
  const [activeTab, setActiveTab] = useState<GroupTabKey>(initialTab);
  const [settlementPrefill, setSettlementPrefill] = useState<SettlementPrefill | null>(null);

  const goToTab = useCallback((tab: GroupTabKey) => {
    setActiveTab(tab);
    const url = tab === "expenses" ? window.location.pathname : `?tab=${tab}`;
    window.history.pushState(null, "", url);
  }, []);

  useEffect(() => {
    const onPopState = () => setActiveTab(tabFromUrl());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const requestSettlement = useCallback(
    (suggestion: SettlementPrefill) => {
      // Fresh object per request: the panel applies a prefill when its
      // identity changes, so re-clicking the same suggestion re-applies.
      setSettlementPrefill({ ...suggestion });
      goToTab("settlements");
    },
    [goToTab],
  );

  const clearSettlementPrefill = useCallback(() => setSettlementPrefill(null), []);

  function onAddExpenseClick(e: React.MouseEvent) {
    e.preventDefault();
    if (activeTab !== "expenses") goToTab("expenses");
    // Wait for the expenses panel to mount (next painted frame), then jump
    // straight to the form and focus its first field. The scroll is
    // instant, not smooth: an animated scroll leaves the form's controls
    // moving (and unclickable in practice) for hundreds of milliseconds.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = document.getElementById("add-expense");
        el?.scrollIntoView({ block: "start" });
        el?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
      });
    });
  }

  return (
    <GroupTabsContext.Provider
      value={{
        activeTab,
        goToTab,
        requestSettlement,
        settlementPrefill,
        clearSettlementPrefill,
      }}
    >
      <div className="flex flex-col gap-6">
        <div role="tablist" aria-label={t("groups.title")} className="flex gap-2 overflow-x-auto">
          {GROUP_TABS.map((tab) => {
            const TabIcon = TAB_ICONS[tab];
            return (
              <Button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                variant={activeTab === tab ? "primary" : "outline"}
                size="sm"
                className="shrink-0 whitespace-nowrap"
                onClick={() => goToTab(tab)}
              >
                <TabIcon className="size-4" />
                {TAB_LABELS[tab]}
              </Button>
            );
          })}
        </div>

        <div role="tabpanel">{panels[activeTab]}</div>

        {/* Spacer so the fixed action bar never covers panel content. */}
        <div aria-hidden className="h-16" />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto w-full max-w-2xl px-6 py-3">
          <a
            href="#add-expense"
            onClick={onAddExpenseClick}
            className={buttonClassName({ className: "w-full" })}
          >
            <IconPlus className="size-5" />
            {t("expenses.add")}
          </a>
        </div>
      </div>
    </GroupTabsContext.Provider>
  );
}
