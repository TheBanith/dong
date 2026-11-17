"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui";
import { t } from "@/i18n";

/** Soft-delete button for an expense (creator or Admin+; the API enforces
 *  the permission). Sends an Idempotency-Key like every financial write. */
export function DeleteExpenseButton({
  groupId,
  expenseId,
}: {
  groupId: string;
  expenseId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <Button
        type="button"
        disabled={busy}
        variant="dangerOutline"
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const res = await fetch(`/api/v1/groups/${groupId}/expenses/${expenseId}`, {
              method: "DELETE",
              headers: { "Idempotency-Key": crypto.randomUUID() },
            });
            if (!res.ok) {
              const data = await res.json().catch(() => null);
              throw new Error(data?.error?.message ?? t("common.error"));
            }
            router.push(`/app/groups/${groupId}`);
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : t("common.error"));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t("common.loading") : t("expenses.delete")}
      </Button>
      {error ? <span className="text-danger">{error}</span> : null}
    </span>
  );
}
