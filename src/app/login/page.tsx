import LoginForm from "@/components/auth/LoginForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.loginTitle")}</h1>
      <LoginForm next={next ?? null} />
    </main>
  );
}
