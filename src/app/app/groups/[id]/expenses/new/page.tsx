import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { systemClock } from "@/adapters/clock";
import ExpenseForm from "@/components/expenses/ExpenseForm";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { sessionFromCookies } from "@/modules/auth/guard";
import { tehranToday } from "@/modules/expenses/validation";
import { listCategories } from "@/modules/groups/categories";
import { getGroup } from "@/modules/groups/service";
import { listMembers } from "@/modules/members/service";

export const dynamic = "force-dynamic";

/** New-expense page: the simple expense form for one group. The date field
 *  is Gregorian YYYY-MM-DD for now (Jalali conversion is Phase 9 polish). */
export default async function NewExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const { id } = await params;

  let data;
  try {
    const { group, member } = await getGroup(session.userId, id);
    const [members, categories] = await Promise.all([
      listMembers(session.userId, id),
      listCategories(session.userId, id),
    ]);
    data = { group, myMember: member, members, categories };
  } catch (err) {
    if (err instanceof ApiError && err.code === "GROUP_NOT_FOUND") notFound();
    throw err;
  }
  const { group, myMember, members, categories } = data;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <p>
        <Link href={`/app/groups/${group.id}`} className="text-teal-800 underline">
          ← {group.name}
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{t("expenses.add")}</h1>
      <ExpenseForm
        groupId={group.id}
        members={members}
        categories={categories}
        myMemberId={myMember.id}
        today={tehranToday(systemClock)}
      />
    </main>
  );
}
