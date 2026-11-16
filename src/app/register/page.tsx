import RegisterRequestForm from "@/components/auth/RegisterRequestForm";
import { t } from "@/i18n";

export default function RegisterPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.registerTitle")}</h1>
      <p className="text-zinc-600">{t("auth.registerHint")}</p>
      <RegisterRequestForm />
    </main>
  );
}
