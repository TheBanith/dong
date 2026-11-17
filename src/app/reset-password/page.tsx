import ResetPasswordForm from "@/components/auth/ResetPasswordForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.resetTitle")}</h1>
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <p className="rounded-card bg-danger-soft p-4 text-danger">{t("auth.noToken")}</p>
      )}
    </main>
  );
}
