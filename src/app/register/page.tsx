import RegisterRequestForm from "@/components/auth/RegisterRequestForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; email?: string }>;
}) {
  const { invite, email } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.registerTitle")}</h1>
      <p className="text-muted">{t("auth.registerHint")}</p>
      <RegisterRequestForm inviteToken={invite ?? null} initialEmail={email ?? ""} />
    </main>
  );
}
