"use client";

import { useGroupTabs, type SettlementPrefill } from "@/components/groups/group-tabs-context";
import { Avatar, Button, EmptyState, IconCheck } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";

export interface SuggestionMember {
  id: string;
  display_name: string;
}

/**
 * Simplify-Debts settle-up suggestions (Redesign R2): moved from the
 * settlements section into the «بالانس‌ها» tab, next to the balances they
 * settle. Still display-only (BAL-4) — «ثبت به‌عنوان تسویه» hands the
 * suggestion to the settlement form through the group-tabs context,
 * which switches to the «تسویه‌ها» tab and prefills the form there.
 */
export default function SettlementSuggestions({
  members,
  suggestions,
}: {
  members: SuggestionMember[];
  suggestions: SettlementPrefill[];
}) {
  const tabs = useGroupTabs();
  const nameOf = (memberId: string) =>
    members.find((m) => m.id === memberId)?.display_name ?? memberId;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t("settlements.suggestionsTitle")}</h3>
      <p className="text-sm text-muted">{t("settlements.suggestionsHint")}</p>
      {suggestions.length === 0 ? (
        <EmptyState
          icon={<IconCheck className="size-6" />}
          title={t("settlements.noSuggestions")}
          className="py-6"
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {suggestions.map((s) => (
            <li
              key={`${s.from_member_id}-${s.to_member_id}-${s.amount}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-surface px-4 py-2 shadow-card"
            >
              <span className="flex items-center gap-1.5">
                <Avatar seed={s.from_member_id} name={nameOf(s.from_member_id)} size="sm" />
                {nameOf(s.from_member_id)} {t("settlements.to")}{" "}
                <Avatar seed={s.to_member_id} name={nameOf(s.to_member_id)} size="sm" />
                {nameOf(s.to_member_id)}
              </span>
              <span className="flex items-center gap-3">
                <span className="font-semibold">
                  {formatToman(BigInt(s.amount))} {t("money.toman")}
                </span>
                {tabs ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => tabs.requestSettlement(s)}
                  >
                    {t("settlements.recordAsSettlement")}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
