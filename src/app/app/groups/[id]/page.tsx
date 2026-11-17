import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { systemClock } from "@/adapters/clock";
import { AddCategoryForm, ArchiveCategoryButton } from "@/components/groups/CategoryForms";
import MemberActions from "@/components/groups/MemberActions";
import { AddGuestForm, InviteMemberForm } from "@/components/groups/MemberForms";
import SettlementPanel from "@/components/settlements/SettlementPanel";
import { Badge, buttonClassName, Card } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";
import { ApiError } from "@/lib/errors";
import { sessionFromCookies } from "@/modules/auth/guard";
import { getGroupBalances } from "@/modules/balances/service";
import { listExpenses } from "@/modules/expenses/service";
import { tehranToday } from "@/modules/expenses/validation";
import { listCategories } from "@/modules/groups/categories";
import { getGroup } from "@/modules/groups/service";
import { listMembers } from "@/modules/members/service";
import { getSettlementSuggestions, listSettlements } from "@/modules/settlements/service";

export const dynamic = "force-dynamic";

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

/** Group detail: members (with role/status badges), categories, and the
 *  Admin+/Owner management forms. Non-members get a 404 (existence is not
 *  leaked, same contract as the API). */
export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const { id } = await params;

  let data;
  try {
    const { group, member } = await getGroup(session.userId, id);
    const [members, categories, expenseList, groupBalances, settlementList, suggestionResult] =
      await Promise.all([
        listMembers(session.userId, id),
        listCategories(session.userId, id, { includeArchived: true }),
        listExpenses(session.userId, id, { limit: 20 }),
        getGroupBalances(session.userId, id),
        listSettlements(session.userId, id, { limit: 50 }),
        getSettlementSuggestions(session.userId, id),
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
    };
  } catch (err) {
    if (err instanceof ApiError && err.code === "GROUP_NOT_FOUND") notFound();
    throw err;
  }
  const { group, myMember, members, categories, expenses, balances, settlements, suggestions } =
    data;
  const adminPlus = myMember.role === "OWNER" || myMember.role === "ADMIN";

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <p>
        <Link href="/app" className="text-accent underline">
          ← {t("groups.title")}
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

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("expenses.title")}</h2>
          <Link href={`/app/groups/${group.id}/expenses/new`} className={buttonClassName()}>
            {t("expenses.add")}
          </Link>
        </div>
        {expenses.length === 0 ? (
          <p className="text-muted">{t("expenses.noExpenses")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {expenses.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/app/groups/${group.id}/expenses/${e.id}`}
                  className="flex items-center justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card hover:bg-surface-raised"
                >
                  <span>{e.description}</span>
                  <span className="text-muted">
                    {formatToman(BigInt(e.total_amount))} {t("money.toman")} ·{" "}
                    <span dir="ltr">{e.expense_date}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("balances.title")}</h2>
        <ul className="flex flex-col gap-2">
          {balances.map((b) => {
            const state = b.balance > 0 ? "creditor" : b.balance < 0 ? "debtor" : "settled";
            return (
              <li
                key={b.member_id}
                className="flex items-center justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card"
              >
                <span className="flex items-center gap-2">
                  <span className="font-medium">{b.display_name}</span>
                  <Badge>{t(`balances.${state}`)}</Badge>
                </span>
                <span className="text-muted">
                  {formatToman(BigInt(Math.abs(b.balance)))} {t("money.toman")}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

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
          suggestions={suggestions}
          myMemberId={myMember.id}
          myRole={myMember.role}
          today={tehranToday(systemClock)}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("members.title")}</h2>
        <ul className="flex flex-col gap-3">
          {members.map((m) => (
            <li
              key={m.id}
              className="rounded-card border border-border bg-surface px-4 py-3 shadow-card"
            >
              <div className="flex flex-wrap items-center gap-2">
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
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("categories.title")}</h2>
        <ul className="flex flex-col gap-2">
          {categories.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card"
            >
              <span className="flex items-center gap-2">
                {c.name}
                {c.is_system ? <Badge>{t("categories.system")}</Badge> : null}
                {c.archived_at ? <Badge>{t("categories.archived")}</Badge> : null}
              </span>
              {adminPlus && !c.archived_at ? (
                <ArchiveCategoryButton groupId={group.id} categoryId={c.id} />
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
    </main>
  );
}
