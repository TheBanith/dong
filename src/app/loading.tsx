import { t } from "@/i18n";

/** App-level loading state (Redesign R1): shown while a route segment
 *  streams in, instead of the previous blank wait on force-dynamic pages. */
export default function Loading() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="text-muted">{t("common.loading")}</p>
    </main>
  );
}
