"use client";

import Link from "next/link";
import { useState } from "react";

import { t } from "@/i18n";

export default function AcceptInviteForm({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onAccept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        setError(t("invite.needLogin"));
        return;
      }
      if (!res.ok) throw new Error(data?.error?.message ?? t("common.error"));
      setGroupId(data.group_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  if (groupId) {
    return (
      <div className="flex flex-col gap-3">
        <p className="rounded-lg bg-teal-50 p-4 text-teal-900">{t("invite.accepted")}</p>
        <Link href={`/app/groups/${groupId}`} className="text-teal-800 underline">
          {t("groups.title")} ←
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-zinc-600">{t("invite.hint")}</p>
      {error ? <p className="rounded-lg bg-red-50 p-4 text-red-800">{error}</p> : null}
      <button
        type="button"
        disabled={busy}
        onClick={onAccept}
        className="rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-50"
      >
        {busy ? t("common.loading") : t("invite.accept")}
      </button>
    </div>
  );
}
