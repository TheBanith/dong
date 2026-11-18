import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Activity } from "lucide-react";

import { systemClock } from "@/adapters/clock";
import AddExpenseDialog, { AddExpenseCta } from "@/components/expenses/AddExpenseDialog";
import ActivityTimeline from "@/components/groups/ActivityTimeline";
import {
  AddCategoryForm,
  ArchiveCategoryButton,
  RestoreCategoryButton,
} from "@/components/groups/CategoryForms";
import DeleteGroupSection from "@/components/groups/DeleteGroupSection";
import GroupTabs from "@/components/groups/GroupTabs";
import type { GroupTabKey } from "@/components/groups/group-tabs-context";
import MemberActions from "@/components/groups/MemberActions";
import { AddGuestForm, InviteMemberForm } from "@/components/groups/MemberForms";
import PersonalBalanceCard from "@/components/groups/PersonalBalanceCard";
import SettlementPanel from "@/components/settlements/SettlementPanel";
import SettlementSuggestions from "@/components/settlements/SettlementSuggestions";
import {
  Avatar,
  Badge,
  Card,
  CategoryIcon,
  EmptyState,
  IconReceipt,
  IconUsers,
} from "@/components/ui";
import { t } from "@/i18n";
import { formatToman, toFaDigits } from "@/lib/digits";
import { formatJalaliDate } from "@/lib/jalali";
import { ApiError } from "@/lib/errors";
import { listGroupActivity } from "@/modules/activity/service";
import { sessionFromCookies } from "@/modules/auth/guard";
import { getGroupBalances, getGroupTotals } from "@/modules/balances/service";
import { listExpenses } from "@/modules/expenses/service";
import { tehranToday } from "@/modules/expenses/validation";
import { listCategories } from "@/modules/groups/categories";
import { getGroup } from "@/modules/groups/service";
import { listMembers } from "@/modules/members/service";
import { getSettlementSuggestions, listSettlements } from "@/modules/settlements/service";

export const dynamic = "force-dynamic";

const TAB_KEYS: readonly GroupTabKey[] = [
  "expenses",
  "balances",
  "settlements",
  "members",
  "categories",
  "activity",
];

function roleLabel(role: string): string {
  if (role === "OWNER") return t("members.roleOwner");
  if (role === "ADMIN") return t("members.roleAdmin");
  return t("members.roleMember");
}

function statusLabel(status: string): string {
  if (status === "ACTIVE") return t("members.statusActive");
  if (status === "INVITED") return t("members.statusInvited");
  return t("members.statusInactive");
}

/** Group detail (Redesign R2; Fixes 2026-11-17; DEC-2026-11-18-C):
 *  header + the personal balance card, then six tabs — هزینه‌ها (list
 *  only) · بالانس‌ها (signed balances + settle-up suggestions) ·
 *  تسویه‌ها (form + history) · اعضا · دسته‌بندی‌ها · فعالیت (A1
 *  timeline) — replacing the pre-R2 mega-scroll. The «ثبت هزینه»
 *  action lives in the sticky T3 Action Dock pinned to the bottom.
 *  The active tab comes from ?tab=… (no param = هزینه‌ها). All sections
 *  keep their existing forms, actions and permission gates; only the
 *  information architecture changed. Non-members get a 404 (existence
 *  is not leaked, same contract as the API). */
export default async function GroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const { id } = await params;
  const { tab } = await searchParams;
  const initialTab: GroupTabKey = TAB_KEYS.includes(tab as GroupTabKey)
    ? (tab as GroupTabKey)
    : "expenses";

  let data;
  try {
    const { group, member } = await getGroup(session.userId, id);
    const [
      members,
      categories,
      expenseList,
      groupBalances,
      settlementList,
      suggestionResult,
      totals,
      activityFeed,
    ] = await Promise.all([
      listMembers(session.userId, id),
      listCategories(session.userId, id, { includeArchived: true }),
      listExpenses(session.userId, id, { limit: 20 }),
      getGroupBalances(session.userId, id),
      listSettlements(session.userId, id, { limit: 50 }),
      getSettlementSuggestions(session.userId, id),
      getGroupTotals(session.userId, id),
      listGroupActivity(session.userId, id, { limit: 50 }),
    ]);
    data = {
      group,
      myMember: member,
      members,
      categories,
      expenses: expenseList.expenses,
      balances: groupBalances.balances,
      settlements: settlementList.settlements,
      suggestions: suggestionResult.suggestions,
      totals,
      activityEvents: activityFeed.events,
    };
  } catch (err) {
    if (err instanceof ApiError && err.code === "GROUP_NOT_FOUND") notFound();
    throw err;
  }
  const {
    group,
    myMember,
    members,
    categories,
    expenses,
    balances,
    settlements,
    suggestions,
    totals,
    activityEvents,
  } = data;
  const adminPlus = myMember.role === "OWNER" || myMember.role === "ADMIN";
  const today = tehranToday(systemClock);
  const myBalance = balances.find((b) => b.member_id === myMember.id)?.balance ?? null;
  const categoryName = (categoryId: string | null) =>
    categoryId ? categories.find((c) => c.id === categoryId)?.name : undefined;
  const memberName = (memberId: string) =>
    members.find((m) => m.id === memberId)?.display_name ?? memberId;

  const expensesPanel = (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("expenses.title")}</h2>
        {expenses.length === 0 ? (
          <EmptyState
            icon={<IconReceipt className="size-6" />}
            title={t("expenses.noExpenses")}
            hint={t("expenses.noExpensesHint")}
            action={<AddExpenseCta />}
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {expenses.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/app/groups/${group.id}/expenses/${e.id}`}
                  className="flex items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-2 shadow-card hover:bg-surface-raised"
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex items-center gap-2">
                      <span>{e.description}</span>
                      {categoryName(e.category_id) ? (
                        <Badge variant="accent" className="gap-1">
                          <CategoryIcon name={categoryName(e.category_id)} className="size-3.5" />
                          {categoryName(e.category_id)}
                        </Badge>
                      ) : null}
                    </span>
                    {e.payers.length > 0 ? (
                      <span className="flex items-center gap-1.5 text-sm text-muted">
                        <span className="flex">
                          {e.payers.slice(0, 3).map((p, i) => (
                            <Avatar
                              key={p.member_id}
                              seed={p.member_id}
                              name={memberName(p.member_id)}
                              size="sm"
                              className={
                                i > 0 ? "-ms-2 ring-2 ring-surface" : "ring-2 ring-surface"
                              }
                            />
                          ))}
                        </span>
                        <span>
                          {memberName(e.payers[0].member_id)}
                          {e.payers.length > 1 ? ` +${toFaDigits(e.payers.length - 1)}` : ""}
                        </span>
                      </span>
                    ) : null}
                  </span>
                  <span className="text-left">
                    <span className="block font-semibold">
                      {formatToman(BigInt(e.total_amount))} {t("money.toman")}
                    </span>
                    <span className="block text-sm text-muted">
                      {formatJalaliDate(e.expense_date)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );

  const balancesPanel = (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("balances.title")}</h2>
        <ul className="flex flex-col gap-2">
          {balances.map((b) => {
            const state = b.balance > 0 ? "creditor" : b.balance < 0 ? "debtor" : "settled";
            const badgeVariant =
              state === "creditor" ? "success" : state === "debtor" ? "danger" : "neutral";
            const amountColor =
              state === "creditor"
                ? "text-success"
                : state === "debtor"
                  ? "text-danger"
                  : "text-muted";
            return (
              <li
                key={b.member_id}
                className="flex items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-2 shadow-card"
              >
                <span className="flex items-center gap-2">
                  <Avatar seed={b.member_id} name={b.display_name} size="sm" />
                  <span className="font-medium">{b.display_name}</span>
                  <Badge variant={badgeVariant}>{t(`balances.${state}`)}</Badge>
                </span>
                <span className={`font-semibold ${amountColor}`}>
                  {state === "settled" ? (
                    <>
                      {formatToman(0n)} {t("money.toman")}
                    </>
                  ) : (
                    <>
                      <span dir="ltr">
                        {state === "creditor" ? "+" : "−"}
                        {formatToman(BigInt(Math.abs(b.balance)))}
                      </span>{" "}
                      {t("money.toman")}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <SettlementSuggestions
        members={members.map((m) => ({ id: m.id, display_name: m.display_name }))}
        suggestions={suggestions}
      />
    </div>
  );

  const settlementsPanel = (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("settlements.title")}</h2>
      <SettlementPanel
        groupId={group.id}
        members={members.map((m) => ({
          id: m.id,
          display_name: m.display_name,
          status: m.status,
        }))}
        balances={balances.map((b) => ({ member_id: b.member_id, balance: b.balance }))}
        settlements={settlements}
        myMemberId={myMember.id}
        myRole={myMember.role}
        today={today}
      />
    </section>
  );

  const membersPanel = (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("members.title")}</h2>
      {members.length === 1 ? (
        <EmptyState
          icon={<IconUsers className="size-6" />}
          title={t("members.onlyYou")}
          hint={t("members.onlyYouHint")}
        />
      ) : null}
      <ul className="flex flex-col gap-3">
        {members.map((m) => (
          <li
            key={m.id}
            className="rounded-card border border-border bg-surface px-4 py-3 shadow-card"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Avatar seed={m.id} name={m.display_name} size="sm" />
              <span className="font-medium">{m.display_name}</span>
              <Badge>{roleLabel(m.role)}</Badge>
              <Badge>{statusLabel(m.status)}</Badge>
              <Badge>
                {m.member_type === "GUEST" ? t("members.guest") : t("members.registered")}
              </Badge>
            </div>
            <div className="mt-2 flex flex-col gap-2">
              <MemberActions
                groupId={group.id}
                memberId={m.id}
                memberRole={m.role}
                memberStatus={m.status}
                myRole={myMember.role}
                isSelf={m.id === myMember.id}
              />
              {adminPlus && m.member_type === "GUEST" && m.status !== "INACTIVE" ? (
                <InviteMemberForm groupId={group.id} memberId={m.id} />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {adminPlus ? (
        <Card className="p-4">
          <AddGuestForm groupId={group.id} />
        </Card>
      ) : null}
      {/* Owner-only danger zone: deleting the group is the owner's
          call alone (the API enforces it too) — admins and members
          never see this section. */}
      {myMember.role === "OWNER" ? (
        <DeleteGroupSection groupId={group.id} groupName={group.name} />
      ) : null}
    </section>
  );

  const categoriesPanel = (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("categories.title")}</h2>
      <ul className="flex flex-col gap-2">
        {categories.map((c) => (
          <li
            key={c.id}
            className="flex items-center justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card"
          >
            <span className={`flex items-center gap-2 ${c.archived_at ? "text-muted" : ""}`}>
              <CategoryIcon name={c.name} className="size-4 text-muted" />
              {c.name}
              {c.is_system ? <Badge>{t("categories.system")}</Badge> : null}
              {c.archived_at ? <Badge>{t("categories.archived")}</Badge> : null}
            </span>
            {adminPlus && !c.archived_at ? (
              <ArchiveCategoryButton groupId={group.id} categoryId={c.id} />
            ) : null}
            {adminPlus && c.archived_at ? (
              <RestoreCategoryButton groupId={group.id} categoryId={c.id} />
            ) : null}
          </li>
        ))}
      </ul>
      {adminPlus ? (
        <Card className="p-4">
          <AddCategoryForm groupId={group.id} />
        </Card>
      ) : null}
    </section>
  );

  const activityPanel = (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("activity.title")}</h2>
      {activityEvents.length === 0 ? (
        <EmptyState
          icon={<Activity className="size-6" aria-hidden="true" />}
          title={t("activity.empty")}
          hint={t("activity.emptyHint")}
        />
      ) : (
        <ActivityTimeline events={activityEvents} />
      )}
    </section>
  );

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6 pb-32">
      <p>
        <Link href="/app" className="text-accent underline">
          → {t("groups.title")}
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{group.name}</h1>
      <p className="text-muted">
        {t("groups.currency")}: {t("groups.toman")} · {t("groups.yourRole")}:{" "}
        {roleLabel(myMember.role)}
      </p>
      <p>
        <Link href={`/app/groups/${group.id}/reports`} className="text-accent underline">
          {t("reports.title")}
        </Link>
      </p>

      <PersonalBalanceCard balance={myBalance} />

      {/* DEC-2026-11-18-C (T3): the primary «ثبت هزینه» action now
          lives in the sticky bottom Action Dock (totals + button),
          which replaces the Fixes-2026-11-17 mid-page button — there
          is exactly one primary add-expense entry point. The host
          still owns the dialog; the expenses EmptyState CTA opens it
          via the window event as before. pb-32 on <main> keeps the
          fixed dock from covering list content. */}
      <AddExpenseDialog
        groupId={group.id}
        members={members}
        categories={categories.filter((c) => !c.archived_at)}
        myMemberId={myMember.id}
        today={today}
        dockTotals={{ groupTotal: totals.group_total, myShare: totals.my_share }}
      />

      <GroupTabs
        initialTab={initialTab}
        panels={{
          expenses: expensesPanel,
          balances: balancesPanel,
          settlements: settlementsPanel,
          members: membersPanel,
          categories: categoriesPanel,
          activity: activityPanel,
        }}
      />
    </main>
  );
}
