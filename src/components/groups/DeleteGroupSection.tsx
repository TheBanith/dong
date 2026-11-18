"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Card, Dialog } from "@/components/ui";
import { t } from "@/i18n";

/**
 * Owner-only danger zone at the bottom of the group page's «اعضا» tab:
 * soft-deletes the whole group via DELETE /api/v1/groups/{id} after an
 * explicit confirmation in the shared Dialog. The API enforces the
 * Owner-only rule (403 FORBIDDEN_ROLE otherwise); this section is only
 * rendered when the viewer is the owner (see the group page), so
 * non-owners never see the action at all. On success the group is gone
 * from everyone's list, so we land back on /app.
 */
export default function DeleteGroupSection({
  groupId,
  groupName,
}: {
  groupId: string;
  groupName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onConfirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/groups/${groupId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      router.push("/app");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t("groups.manage")}</h3>
      <Card className="border-danger-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{t("groups.deleteHint")}</p>
          <Button
            type="button"
            variant="dangerOutline"
            onClick={() => {
              setError(null);
              setOpen(true);
            }}
          >
            {t("groups.delete")}
          </Button>
        </div>
      </Card>

      <Dialog
        open={open}
        onClose={() => {
          // While the delete is in flight the dialog stays up: ESC,
          // backdrop click and the close button all route through here.
          if (!busy) setOpen(false);
        }}
        title={t("groups.delete")}
      >
        <div className="flex flex-col gap-4">
          <p>{t("groups.deleteConfirmBody").replace("{group}", groupName)}</p>
          {error ? (
            <p className="rounded-card bg-danger-soft p-3 text-danger">{error}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="danger" disabled={busy} onClick={onConfirm}>
              {busy ? t("common.loading") : t("groups.delete")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
