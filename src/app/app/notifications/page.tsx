import Link from "next/link";
import { redirect } from "next/navigation";

import NotificationList from "@/components/notifications/NotificationList";
import NotificationPreferencesForm from "@/components/notifications/NotificationPreferencesForm";
import { t } from "@/i18n";
import { sessionFromCookies } from "@/modules/auth/guard";
import { listGroups } from "@/modules/groups/service";
import {
  getNotificationPreferences,
  listNotifications,
} from "@/modules/notifications/service";

export const dynamic = "force-dynamic";

/** Notifications page (Phase 9): list + mark-read + preferences. */
export default async function NotificationsPage() {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");

  const [{ notifications, unread_count }, preferences, groups] = await Promise.all([
    listNotifications(session.userId, { limit: 50 }),
    getNotificationPreferences(session.userId),
    listGroups(session.userId),
  ]);
  const groupNames = Object.fromEntries(groups.map((g) => [g.id, g.name]));

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <p>
        <Link href="/app" className="text-teal-800 underline">
          ← {t("groups.title")}
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{t("notifications.title")}</h1>

      <NotificationList
        initialNotifications={notifications}
        initialUnreadCount={unread_count}
        groupNames={groupNames}
      />

      <NotificationPreferencesForm initial={preferences} />
    </main>
  );
}
