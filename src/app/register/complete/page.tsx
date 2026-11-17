import RegisterCompleteForm from "@/components/auth/RegisterCompleteForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

export default async function RegisterCompletePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; invite?: string }>;
}) {
  const { token, invite } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.completeTitle")}</h1>
      <p className="text-muted">{t("auth.completeHint")}</p>
      {token ? (
        <RegisterCompleteForm token={token} invite={invite ?? null} />
      ) : (
        <p className="rounded-card bg-danger-soft p-4 text-danger">{t("auth.noToken")}</p>
      )}
    </main>
  );
}
