import LoginForm from "@/components/auth/LoginForm";
import { t } from "@/i18n";

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.loginTitle")}</h1>
      <LoginForm />
    </main>
  );
}
