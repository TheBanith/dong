import AcceptInviteForm from "@/components/groups/AcceptInviteForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

/** Landing page for invitation email links: /accept-invite?token=… */
export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("invite.title")}</h1>
      {token ? (
        <AcceptInviteForm token={token} />
      ) : (
        <p className="rounded-card bg-danger-soft p-4 text-danger">{t("invite.noToken")}</p>
      )}
    </main>
  );
}
