"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";
import { acceptInvitePath, clearPendingInvite, readPendingInvite } from "@/lib/pending-invite";

export default function RegisterCompleteForm({
  token,
  invite,
}: {
  token: string;
  invite?: string | null;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/auth/register/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, display_name: displayName, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      // Seamless invite flow: the invite carried in the completion link
      // wins; the browser-remembered invite is the fallback. Either way
      // the new user lands back on the invite, which auto-joins them.
      const pending = invite ?? readPendingInvite();
      clearPendingInvite();
      router.push(pending ? acceptInvitePath(pending) : "/app");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span>{t("auth.displayName")}</span>
        <Input
          type="text"
          required
          maxLength={100}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>{t("auth.password")}</span>
        <Input
          type="password"
          required
          minLength={8}
          dir="ltr"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="text-left"
        />
      </label>
      {error ? <p className="text-danger">{error}</p> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t("common.loading") : t("auth.submitComplete")}
      </Button>
    </form>
  );
}
