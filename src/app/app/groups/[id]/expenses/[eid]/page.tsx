import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { systemClock } from "@/adapters/clock";
import ExpenseEditSection from "@/components/expenses/ExpenseEditSection";
import { Avatar, Badge } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman, toFaDigits } from "@/lib/digits";
import { formatJalaliDate } from "@/lib/jalali";
import { ApiError } from "@/lib/errors";
import { sessionFromCookies } from "@/modules/auth/guard";
import { getExpense, listExpenseVersions } from "@/modules/expenses/service";
import { tehranToday } from "@/modules/expenses/validation";
import { listCategories } from "@/modules/groups/categories";
import { getGroup } from "@/modules/groups/service";
import { listMembers } from "@/modules/members/service";

export const dynamic = "force-dynamic";

function changeLabel(changeType: string): string {
  if (changeType === "CREATE") return t("expenses.changeCreate");
  if (changeType === "UPDATE") return t("expenses.changeUpdate");
  return t("expenses.changeDelete");
}

function methodLabel(method: string): string {
  if (method === "EQUAL") return t("expenses.methodEqual");
  if (method === "SHARES") return t("expenses.methodShares");
  if (method === "PERCENT") return t("expenses.methodPercent");
  if (method === "EXACT") return t("expenses.methodExact");
  if (method === "ITEMIZED") return t("expenses.methodItemized");
  return method;
}

function adjustmentLabel(type: string): string {
  if (type === "DISCOUNT") return t("expenses.adjDiscount");
  if (type === "SERVICE") return t("expenses.adjService");
  if (type === "TAX") return t("expenses.adjTax");
  if (type === "TIP") return t("expenses.adjTip");
  return type;
}

/** Expense detail (Redesign R3): view-first — fields, payers, splits,
 *  the full version history — with the edit form behind the «ویرایش»
 *  action (ExpenseEditSection) for the creator or Admin+, next to the
 *  soft-delete action. Dates render Jalali (lib/jalali). */
export default async function ExpenseDetailPage({
  params,
}: {
  params: Promise<{ id: string; eid: string }>;
}) {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const { id, eid } = await params;

  let data;
  try {
    const { group, member } = await getGroup(session.userId, id);
    const expense = await getExpense(session.userId, id, eid);
    const [members, categories, versions] = await Promise.all([
      listMembers(session.userId, id),
      listCategories(session.userId, id, { includeArchived: true }),
      listExpenseVersions(session.userId, id, eid),
    ]);
    data = { group, myMember: member, expense, members, categories, versions };
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.code === "GROUP_NOT_FOUND" || err.code === "EXPENSE_NOT_FOUND")
    ) {
      notFound();
    }
    throw err;
  }
  const { group, myMember, expense, members, categories, versions } = data;
  const memberName = (memberId: string) =>
    members.find((m) => m.id === memberId)?.display_name ?? memberId;
  const categoryName = expense.category_id
    ? (categories.find((c) => c.id === expense.category_id)?.name ?? expense.category_id)
    : null;
  const canModify =
    expense.status === "active" &&
    (expense.created_by_member_id === myMember.id ||
      myMember.role === "OWNER" ||
      myMember.role === "ADMIN");

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <p>
        <Link href={`/app/groups/${group.id}`} className="text-accent underline">
          → {group.name}
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">{expense.description}</h1>
        {expense.status === "deleted" ? (
          <Badge variant="danger">{t("expenses.statusDeleted")}</Badge>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-sm text-faint">{t("expenses.total")}</dt>
          <dd className="font-semibold">
            {formatToman(BigInt(expense.total_amount))} {t("money.toman")}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-faint">{t("expenses.date")}</dt>
          <dd>{formatJalaliDate(expense.expense_date)}</dd>
        </div>
        <div>
          <dt className="text-sm text-faint">{t("expenses.splitMethod")}</dt>
          <dd>{methodLabel(expense.split_method)}</dd>
        </div>
        <div>
          <dt className="text-sm text-faint">{t("expenses.createdBy")}</dt>
          <dd>{memberName(expense.created_by_member_id)}</dd>
        </div>
        {categoryName ? (
          <div>
            <dt className="text-sm text-faint">{t("expenses.category")}</dt>
            <dd>{categoryName}</dd>
          </div>
        ) : null}
        {expense.note ? (
          <div>
            <dt className="text-sm text-faint">{t("expenses.note")}</dt>
            <dd>{expense.note}</dd>
          </div>
        ) : null}
      </dl>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t("expenses.payers")}</h2>
        <ul className="flex flex-col gap-1">
          {expense.payers.map((p) => (
            <li
              key={p.member_id}
              className="flex justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card"
            >
              <span className="flex items-center gap-2">
                <Avatar seed={p.member_id} name={memberName(p.member_id)} size="sm" />
                {memberName(p.member_id)}
              </span>
              <span>
                {formatToman(BigInt(p.amount))} {t("money.toman")}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {expense.split_method === "ITEMIZED" && expense.items && expense.adjustments ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("expenses.breakdown")}</h2>
          <ul className="flex flex-col gap-1">
            {expense.items.map((item, i) => (
              <li
                key={i}
                className="rounded-card border border-border bg-surface px-4 py-2 shadow-card"
              >
                <div className="flex justify-between">
                  <span>
                    {item.name}
                    {item.quantity > 1 ? ` × ${toFaDigits(item.quantity)}` : ""}
                  </span>
                  <span>
                    {formatToman(BigInt(item.line_total))} {t("money.toman")}
                  </span>
                </div>
                <ul className="mt-1 flex flex-col gap-0.5 text-sm text-muted">
                  {item.shares.map((s) => (
                    <li key={s.member_id} className="flex justify-between">
                      <span className="flex items-center gap-1.5">
                        <Avatar seed={s.member_id} name={memberName(s.member_id)} size="sm" />
                        {memberName(s.member_id)}
                      </span>
                      <span>
                        {formatToman(BigInt(s.share_amount))} {t("money.toman")}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-sm text-faint">{t("expenses.subtotal")}</dt>
              <dd className="font-semibold">
                {formatToman(BigInt(expense.items.reduce((a, item) => a + item.line_total, 0)))}{" "}
                {t("money.toman")}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-faint">{t("expenses.net")}</dt>
              <dd className="font-semibold">
                {formatToman(
                  BigInt(
                    expense.items.reduce((a, item) => a + item.line_total, 0) -
                      (expense.adjustments.find((a) => a.type === "DISCOUNT")?.computed_amount ??
                        0),
                  ),
                )}{" "}
                {t("money.toman")}
              </dd>
            </div>
          </dl>
          <ul className="flex flex-col gap-1">
            {expense.adjustments.map((adj) => (
              <li
                key={adj.type}
                className="flex justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card"
              >
                <span>
                  {adjustmentLabel(adj.type)} (
                  {adj.mode === "PERCENT"
                    ? `${toFaDigits(String((adj.value_permille ?? 0) / 10)).replace(".", "٫")}٪`
                    : t("expenses.modeFixed")}
                  )
                </span>
                <span>
                  {adj.type === "DISCOUNT" ? "−" : "+"}
                  {formatToman(BigInt(adj.computed_amount))} {t("money.toman")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t("expenses.shares")}</h2>
        <ul className="flex flex-col gap-1">
          {expense.splits.map((s) => (
            <li
              key={s.member_id}
              className="flex justify-between rounded-card border border-border bg-surface px-4 py-2 shadow-card"
            >
              <span className="flex items-center gap-2">
                <Avatar seed={s.member_id} name={memberName(s.member_id)} size="sm" />
                {memberName(s.member_id)}
              </span>
              <span>
                {formatToman(BigInt(s.share_amount))} {t("money.toman")}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t("expenses.versions")}</h2>
        <ul className="flex flex-col gap-1">
          {versions.map((v) => (
            <li
              key={v.version_number}
              className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface px-4 py-2 shadow-card"
            >
              <span>
                {t("expenses.version")} {toFaDigits(v.version_number)}: {changeLabel(v.change_type)}
              </span>
              <Badge>{memberName(v.edited_by_member_id)}</Badge>
              <span className="text-muted">
                {formatToman(BigInt(v.snapshot.total_amount))} {t("money.toman")}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {canModify ? (
        <ExpenseEditSection
          groupId={group.id}
          members={members}
          categories={categories.filter((c) => !c.archived_at)}
          myMemberId={myMember.id}
          today={tehranToday(systemClock)}
          expenseId={expense.id}
          currentVersion={expense.current_version}
          initial={expense}
        />
      ) : null}
    </main>
  );
}
