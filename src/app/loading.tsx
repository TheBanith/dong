import { Skeleton } from "@/components/ui";
import { t } from "@/i18n";

/** App-level loading state (Redesign R1; R4: skeleton blocks instead of
 *  a lone line of text): shown while a route segment streams in, instead
 *  of the previous blank wait on force-dynamic pages. The group page has
 *  its own, layout-faithful skeleton (app/groups/[id]/loading.tsx). */
export default function Loading() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <span className="sr-only">{t("common.loading")}</span>
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-5 w-64" />
      <Skeleton className="h-20 w-full rounded-card" />
      <Skeleton className="h-20 w-full rounded-card" />
      <Skeleton className="h-20 w-full rounded-card" />
    </main>
  );
}
