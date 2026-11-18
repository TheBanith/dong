import Link from "next/link";
import { redirect } from "next/navigation";

import LogoutButtons from "@/components/auth/LogoutButtons";
import CreateGroupDialog, { CreateGroupCta } from "@/components/groups/CreateGroupDialog";
import GroupsSummaryCard from "@/components/groups/GroupsSummaryCard";
import { Avatar, Badge, buttonClassName, EmptyState, IconBell, IconUsers } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman, toFaDigits } from "@/lib/digits";
import { formatJalaliDate } from "@/lib/jalali";
import { sessionFromCookies } from "@/modules/auth/guard";
import { getMe } from "@/modules/auth/service";
import { listGroups, type PublicGroup } from "@/modules/groups/service";
import { getUnreadNotificationCount } from "@/modules/notifications/service";

export const dynamic = "force-dynamic";

function roleLabel(role: string): string {
  if (role === "OWNER") return t("members.roleOwner");
  if (role === "ADMIN") return t("members.roleAdmin");
  return t("members.roleMember");
}

/**
 * The caller's balance in one group as a signed pill (Direction B):
 * success «+۴۰٬۰۰۰ تومان» when they are owed money, danger «−۱۵٬۰۰۰
 * تومان» when they owe, neutral «تسویه» at zero — the same language as
 * the group page's balance rows.
 */
function BalancePill({ balance }: { balance: bigint }) {
  if (balance === 0n) {
    return <Badge variant="neutral">{t("balances.settled")}</Badge>;
  }
  const creditor = balance > 0n;
  return (
    <Badge variant={creditor ? "success" : "danger"}>
      <span dir="ltr">
        {creditor ? "+" : "−"}
        {formatToman(creditor ? balance : -balance)}
      </span>{" "}
      {t("money.toman")}
    </Badge>
  );
}

function GroupCard({ group }: { group: PublicGroup }) {
  const balance = BigInt(group.my_balance ?? "0");
  return (
    <Link
      href={`/app/groups/${group.id}`}
      className="flex flex-col gap-2 rounded-card border border-border bg-surface px-4 py-3 shadow-card hover:bg-surface-raised"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="font-medium">{group.name}</span>
        <Badge variant="accent" size="sm">
          {t("groups.yourRole")}: {roleLabel(group.my_role ?? "MEMBER")}
        </Badge>
      </span>
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <span className="flex items-center" aria-hidden="true">
            {(group.members_preview ?? []).map((member, i) => (
              <Avatar
                key={member.id}
                seed={member.id}
                name={member.display_name}
                size="sm"
                className={i === 0 ? "ring-2 ring-surface" : "-ms-2 ring-2 ring-surface"}
              />
            ))}
          </span>
          <span className="text-sm text-muted">
            {t("groups.memberCount").replace("{count}", toFaDigits(group.member_count ?? 0))}
          </span>
        </span>
        <BalancePill balance={balance} />
      </span>
      {group.last_expense ? (
        <span className="text-sm text-faint">
          {t("groups.lastExpense")
            .replace("{description}", group.last_expense.description)
            .replace("{date}", formatJalaliDate(group.last_expense.expense_date))}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * Logged-in home (Direction B «داشبورد پول», DEC-2026-11-18-B):
 * money-first — a summary card with the user's net position across all
 * groups, then live group cards (avatars, member count, balance pill,
 * last expense), and group creation behind a dialog instead of the old
 * permanent form card.
 */
export default async function AppPage() {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const user = await getMe(session.userId);
  const groups = await listGroups(session.userId);
  const unreadCount = await getUnreadNotificationCount(session.userId);
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("auth.appTitle")}</h1>
        <Link
          href="/app/notifications"
          className={buttonClassName({ variant: "outline", size: "sm", className: "relative" })}
        >
          <IconBell className="size-4" />
          {t("notifications.title")}
          {unreadCount > 0 ? (
            <span className="absolute -top-2 -end-2 rounded-full bg-danger px-1.5 py-0.5 text-xs font-bold text-on-danger">
              {toFaDigits(unreadCount)}
            </span>
          ) : null}
        </Link>
      </div>
      <p>
        {t("auth.welcome")}، {user.display_name}
      </p>

      <GroupsSummaryCard balances={groups.map((g) => BigInt(g.my_balance ?? "0"))} />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("groups.title")}</h2>
        {groups.length === 0 ? (
          <EmptyState
            icon={<IconUsers className="size-6" />}
            title={t("groups.noGroups")}
            action={<CreateGroupCta />}
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((g) => (
              <li key={g.id}>
                <GroupCard group={g} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <CreateGroupDialog />

      <LogoutButtons />
    </main>
  );
}
