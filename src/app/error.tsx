"use client";

import { Button } from "@/components/ui";
import { t } from "@/i18n";

/** App-level error boundary (Redesign R1): a token-styled fallback with a
 *  retry action, instead of Next's default unstyled error screen. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-danger">{t("common.error")}</p>
      <Button type="button" onClick={reset}>
        {t("common.retry")}
      </Button>
    </main>
  );
}
