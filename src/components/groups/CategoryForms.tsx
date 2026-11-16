"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { t } from "@/i18n";

export function AddCategoryForm({ groupId }: { groupId: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/groups/${groupId}/categories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      setName("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1">
        <span>{t("categories.name")}</span>
        <input
          type="text"
          required
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="rounded-lg border border-zinc-300 px-3 py-2"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-50"
      >
        {busy ? t("common.loading") : t("categories.add")}
      </button>
      {error ? <p className="w-full text-red-700">{error}</p> : null}
    </form>
  );
}

export function ArchiveCategoryButton({
  groupId,
  categoryId,
}: {
  groupId: string;
  categoryId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="rounded-lg border border-zinc-300 px-3 py-1 text-sm disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        await fetch(`/api/v1/groups/${groupId}/categories/${categoryId}/archive`, {
          method: "POST",
        }).catch(() => undefined);
        router.refresh();
      }}
    >
      {t("categories.archive")}
    </button>
  );
}
