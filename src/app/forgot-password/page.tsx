import ForgotPasswordForm from "@/components/auth/ForgotPasswordForm";
import { t } from "@/i18n";

export default function ForgotPasswordPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.forgotTitle")}</h1>
      <p className="text-zinc-600">{t("auth.forgotHint")}</p>
      <ForgotPasswordForm />
    </main>
  );
}
