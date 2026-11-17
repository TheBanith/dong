import Link from "next/link";

import { buttonClassName, Shamsa, TileBand } from "@/components/ui";
import { t } from "@/i18n";

const FEATURES = ["app.features.split", "app.features.balances", "app.features.settle"] as const;

export default function Home() {
  return (
    <>
      {/* کاشی identity (R5): the public face carries the tilework too —
          frieze band on top, the Shamsa medallion as the hero mark. */}
      <TileBand />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
        <Shamsa className="size-28" />
        <h1 className="text-4xl font-bold">{t("app.name")}</h1>
        <p className="text-lg text-muted">{t("app.tagline")}</p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Link href="/login" className={buttonClassName({ size: "lg" })}>
            {t("app.loginCta")}
          </Link>
          <Link href="/register" className={buttonClassName({ variant: "outline", size: "lg" })}>
            {t("app.registerCta")}
          </Link>
        </div>
        <ul className="mt-4 flex flex-col gap-2 text-start">
          {FEATURES.map((key) => (
            <li key={key} className="flex items-baseline gap-2">
              <span aria-hidden className="font-bold text-accent">
                ✓
              </span>
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm">
          <Link href="/privacy" className="text-faint underline">
            {t("privacy.title")}
          </Link>
        </p>
      </main>
    </>
  );
}
