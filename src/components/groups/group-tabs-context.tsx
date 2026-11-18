"use client";

import { createContext, useContext } from "react";

/**
 * Group-page tabs coordination (Redesign R2). The tab shell (GroupTabs)
 * owns the active tab and a one-shot settlement prefill: the settle-up
 * suggestions now live in the «بالانس‌ها» tab while the settlement form
 * lives in «تسویه‌ها», so «ثبت به‌عنوان تسویه» requests a settlement
 * through this context — the shell switches tab and the (freshly mounted)
 * SettlementPanel applies the prefill on mount. Rendering is unaffected
 * when no provider is present (hook returns null).
 */

export type GroupTabKey =
  | "expenses"
  | "balances"
  | "settlements"
  | "members"
  | "categories"
  | "activity";

export const GROUP_TABS: readonly GroupTabKey[] = [
  "expenses",
  "balances",
  "settlements",
  "members",
  "categories",
  "activity",
] as const;

export interface SettlementPrefill {
  from_member_id: string;
  to_member_id: string;
  amount: number;
}

export interface GroupTabsContextValue {
  activeTab: GroupTabKey;
  goToTab: (tab: GroupTabKey) => void;
  /** Switch to the settlements tab and prefill the form with a suggestion. */
  requestSettlement: (suggestion: SettlementPrefill) => void;
  settlementPrefill: SettlementPrefill | null;
  clearSettlementPrefill: () => void;
}

export const GroupTabsContext = createContext<GroupTabsContextValue | null>(null);

export function useGroupTabs(): GroupTabsContextValue | null {
  return useContext(GroupTabsContext);
}
