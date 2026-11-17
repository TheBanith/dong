import Link from "next/link";

import { t } from "@/i18n";

const SECTIONS = [
  ["privacy.dataTitle", "privacy.dataBody"],
  ["privacy.purposeTitle", "privacy.purposeBody"],
  ["privacy.sharingTitle", "privacy.sharingBody"],
  ["privacy.emailTitle", "privacy.emailBody"],
  ["privacy.retentionTitle", "privacy.retentionBody"],
  ["privacy.rightsTitle", "privacy.rightsBody"],
] as const;

export default function PrivacyPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t("privacy.title")}</h1>
      <p className="leading-8 text-zinc-600 dark:text-zinc-400">{t("privacy.intro")}</p>
      {SECTIONS.map(([titleKey, bodyKey]) => (
        <section key={titleKey} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t(titleKey)}</h2>
          <p className="leading-8 text-zinc-600 dark:text-zinc-400">{t(bodyKey)}</p>
        </section>
      ))}
      <p className="text-sm text-zinc-500">{t("privacy.lastUpdated")}</p>
      <Link href="/" className="text-teal-800 underline">
        {t("common.back")}
      </Link>
    </main>
  );
}
