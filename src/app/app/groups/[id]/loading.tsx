import { Skeleton } from "@/components/ui";
import { t } from "@/i18n";

/**
 * Group page loading state (Redesign R4): a skeleton mirroring the real
 * layout — back link, group title, the personal balance card, the tab
 * bar and a few expense rows — so navigating into a group shows the
 * page's shape while its data loads, not a blank screen. Covers the
 * nested expense/report routes too (nearest loading boundary).
 */
export default function GroupLoading() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <span className="sr-only">{t("common.loading")}</span>
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-5 w-56" />
      <Skeleton className="h-24 w-full rounded-card" />
      <div className="flex gap-2">
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-20" />
        <Skeleton className="h-9 w-28" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-16 w-full rounded-card" />
        <Skeleton className="h-16 w-full rounded-card" />
        <Skeleton className="h-16 w-full rounded-card" />
      </div>
    </main>
  );
}
