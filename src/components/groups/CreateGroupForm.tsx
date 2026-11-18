"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";

export default function CreateGroupForm({
  onSuccess,
}: {
  /**
   * Optional success hook (Direction B): when given, it replaces the
   * built-in navigation — the dialog host closes itself and performs
   * the same push to the new group. Without it the form navigates
   * directly, as before.
   */
  onSuccess?: (groupId: string) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message ?? t("common.error"));
      if (onSuccess) onSuccess(data.group.id);
      else router.push(`/app/groups/${data.group.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span>{t("groups.name")}</span>
        <Input
          type="text"
          required
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <p className="text-sm text-faint">
        {t("groups.currency")}: {t("groups.toman")}
      </p>
      {error ? <p className="text-danger">{error}</p> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t("common.loading") : t("groups.create")}
      </Button>
    </form>
  );
}
