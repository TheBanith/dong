"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";

async function postJson(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error?.message ?? t("common.error"));
  }
}

export function AddGuestForm({ groupId }: { groupId: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/v1/groups/${groupId}/members`, { display_name: name });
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
        <span>{t("members.displayName")}</span>
        <Input
          type="text"
          required
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <Button type="submit" disabled={busy}>
        {busy ? t("common.loading") : t("members.addGuest")}
      </Button>
      {error ? <p className="w-full text-danger">{error}</p> : null}
    </form>
  );
}

export function InviteMemberForm({ groupId, memberId }: { groupId: string; memberId: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await postJson(`/api/v1/groups/${groupId}/members/${memberId}/invite`, { email });
      setDone(true);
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
        <span>{t("members.email")}</span>
        <Input
          type="email"
          required
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="text-left"
        />
      </label>
      <Button type="submit" disabled={busy} variant="outlineAccent">
        {busy ? t("common.loading") : t("members.invite")}
      </Button>
      {done ? <p className="w-full text-success">{t("members.inviteSent")}</p> : null}
      {error ? <p className="w-full text-danger">{error}</p> : null}
    </form>
  );
}
