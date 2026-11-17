"use client";

import { useEffect, useState } from "react";

import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";
import { rememberPendingInvite } from "@/lib/pending-invite";

export default function RegisterRequestForm({
  inviteToken,
  initialEmail,
}: {
  inviteToken?: string | null;
  initialEmail?: string;
}) {
  const [email, setEmail] = useState(initialEmail ?? "");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Seamless invite flow: remember the pending invitation in this browser
  // as a fallback carry; the primary carry is the invite_token sent with
  // the request, which the server embeds in the completion email link.
  useEffect(() => {
    if (inviteToken) rememberPendingInvite(inviteToken);
  }, [inviteToken]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/auth/register/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          ...(inviteToken ? { invite_token: inviteToken } : {}),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      // The API response is identical whether or not the email is already
      // registered (anti-enumeration); the message mirrors that.
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return <p className="rounded-card bg-accent-soft p-4">{t("auth.registerDone")}</p>;
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span>{t("auth.email")}</span>
        <Input
          type="email"
          required
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="text-left"
        />
      </label>
      {error ? <p className="text-danger">{error}</p> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t("common.loading") : t("auth.submitRegister")}
      </Button>
    </form>
  );
}
