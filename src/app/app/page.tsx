import Link from "next/link";
import { redirect } from "next/navigation";

import LogoutButtons from "@/components/auth/LogoutButtons";
import CreateGroupForm from "@/components/groups/CreateGroupForm";
import { t } from "@/i18n";
import { toFaDigits } from "@/lib/digits";
import { sessionFromCookies } from "@/modules/auth/guard";
import { getMe } from "@/modules/auth/service";
import { listGroups } from "@/modules/groups/service";
import { getUnreadNotificationCount } from "@/modules/notifications/service";

export const dynamic = "force-dynamic";

function roleLabel(role: string): string {
  if (role === "OWNER") return t("members.roleOwner");
  if (role === "ADMIN") return t("members.roleAdmin");
  return t("members.roleMember");
}

/** Logged-in home: the user's groups + create-group form (Phase 2). */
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
          className="relative rounded-lg border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-50"
        >
          {t("notifications.title")}
          {unreadCount > 0 ? (
            <span className="absolute -top-2 -end-2 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-bold text-white">
              {toFaDigits(unreadCount)}
            </span>
          ) : null}
        </Link>
      </div>
      <p>
        {t("auth.welcome")}، {user.display_name}
      </p>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("groups.title")}</h2>
        {groups.length === 0 ? (
          <p className="text-zinc-600">{t("groups.noGroups")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((g) => (
              <li key={g.id}>
                <Link
                  href={`/app/groups/${g.id}`}
                  className="flex items-center justify-between rounded-lg border border-zinc-200 px-4 py-3 hover:bg-zinc-50"
                >
                  <span className="font-medium">{g.name}</span>
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-sm text-teal-800">
                    {t("groups.yourRole")}: {roleLabel(g.my_role ?? "MEMBER")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-zinc-200 p-4">
        <h2 className="mb-3 text-lg font-semibold">{t("groups.create")}</h2>
        <CreateGroupForm />
      </section>

      <LogoutButtons />
    </main>
  );
}
