import AuthEntryForm from "@/components/auth/AuthEntryForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

/**
 * /register — the same unified auth entry as /login (DEC-2026-11-18-A);
 * the router decides login vs create-account from the email itself.
 * `invite` carries a pending group invitation through the entry and
 * `email` pre-fills (and auto-routes) — both set by the invite landing.
 */
export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; email?: string; next?: string }>;
}) {
  const { invite, email, next } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.registerTitle")}</h1>
      <AuthEntryForm
        next={next ?? null}
        initialEmail={email ?? ""}
        inviteToken={invite ?? null}
      />
    </main>
  );
}
