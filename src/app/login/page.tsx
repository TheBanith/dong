import AuthEntryForm from "@/components/auth/AuthEntryForm";
import { t } from "@/i18n";

export const dynamic = "force-dynamic";

/**
 * /login — the unified auth entry (DEC-2026-11-18-A): email first, then
 * the router sends existing accounts to the password step and new
 * emails to create-account. `email` pre-fills (and auto-routes) when a
 * caller already knows it; the invite landing's login door deliberately
 * does NOT pass the invited email — an existing user may log in with a
 * different address than the invited one.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string; invite?: string }>;
}) {
  const { next, email, invite } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("auth.loginTitle")}</h1>
      <AuthEntryForm
        next={next ?? null}
        initialEmail={email ?? ""}
        inviteToken={invite ?? null}
      />
    </main>
  );
}
