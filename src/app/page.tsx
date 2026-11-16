import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <h1 className="text-4xl font-bold">{t("app.name")}</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">{t("app.tagline")}</p>
      <p className="text-sm text-zinc-500">
        {/* Phase 0 smoke display: proves the Persian digit formatter end to end. */}
        {formatToman(574040n)} {t("money.toman")}
      </p>
    </main>
  );
}
