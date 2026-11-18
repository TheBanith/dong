"use client";

import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";

import { Activity } from "lucide-react";

import {
  Button,
  IconExchange,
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
  activity: t("activity.title"),
};

/** The activity tab's icon is the real Lucide `Activity` glyph
 *  (DEC-2026-11-18-C: new icons come from lucide-react, not hand-drawn
 *  paths); it is wrapped to the local IconProps shape. */
function IconActivityTab(props: IconProps) {
  return <Activity {...props} />;
}

/** Redesign R4: one stroke icon per tab (decorative — the label text
 *  remains the accessible name). */
const TAB_ICONS: Record<GroupTabKey, ComponentType<IconProps>> = {
  expenses: IconReceipt,
  balances: IconScale,
  settlements: IconExchange,
  members: IconUsers,
  categories: IconTag,
  activity: IconActivityTab,
};

function tabFromUrl(): GroupTabKey {
  const param = new URLSearchParams(window.location.search).get("tab");
  return (GROUP_TABS as readonly string[]).includes(param ?? "")
    ? (param as GroupTabKey)
    : "expenses";
}

/**
 * Group page tab shell (Redesign R2): replaces the pre-R2 mega-scroll
 * (six sections, ~4 phone screens) with tabs — هزینه‌ها (default) ·
 * بالانس‌ها · تسویه‌ها · اعضا · دسته‌بندی‌ها · فعالیت (added by
 * DEC-2026-11-18-C). Only the active panel is
 * mounted. The active tab is mirrored to ?tab=… via the History API so
 * deep links and the browser back/forward buttons work; the server
 * renders the tab named by the query (no-param = هزینه‌ها).
 *
 * (Fixes 2026-11-17 removed the R2 sticky bottom «ثبت هزینه» bar: the
 * action now sits mid-page above this shell and opens a modal.)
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
      </div>
    </GroupTabsContext.Provider>
  );
}
