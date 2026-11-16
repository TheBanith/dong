import { redirect } from "next/navigation";

import LogoutButtons from "@/components/auth/LogoutButtons";
import { t } from "@/i18n";
import { sessionFromCookies } from "@/modules/auth/guard";
import { getMe } from "@/modules/auth/service";

export const dynamic = "force-dynamic";

/**
 * Protected placeholder for the logged-in area (Phase 1). Unauthenticated
 * visitors are redirected to /login; group features land here in Phase 2+.
 */
export default async function AppPage() {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const user = await getMe(session.userId);
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.appTitle")}</h1>
      <p>
        {t("auth.welcome")}، {user.display_name}
      </p>
      <p className="text-zinc-600">
        {t("auth.loggedInAs")}: <span dir="ltr">{user.email}</span>
      </p>
      <LogoutButtons />
    </main>
  );
}
