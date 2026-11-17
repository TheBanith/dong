import Link from "next/link";

import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <h1 className="text-4xl font-bold">{t("app.name")}</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">{t("app.tagline")}</p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/login"
          className="rounded-lg bg-teal-700 px-6 py-2.5 text-white"
        >
          {t("app.loginCta")}
        </Link>
        <Link
          href="/register"
          className="rounded-lg border border-zinc-300 px-6 py-2.5 dark:border-zinc-700"
        >
          {t("app.registerCta")}
        </Link>
      </div>
      <p className="text-sm text-zinc-500">
        {/* Phase 0 smoke display: proves the Persian digit formatter end to end. */}
        {formatToman(574040n)} {t("money.toman")}
      </p>
      <p className="mt-4 text-sm">
        <Link href="/privacy" className="text-zinc-500 underline">
          {t("privacy.title")}
        </Link>
      </p>
    </main>
  );
}
