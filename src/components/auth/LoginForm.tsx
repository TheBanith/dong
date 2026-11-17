"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";
import { acceptInvitePath, clearPendingInvite, readPendingInvite } from "@/lib/pending-invite";
import { safeRelativeNext } from "@/lib/safe-next";

export default function LoginForm({ next }: { next?: string | null }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      // Seamless invite flow: an explicit safe `next` wins; otherwise a
      // pending invitation remembered in this browser takes the user
      // back to the invite; failing both, the app home.
      const target = safeRelativeNext(next);
      if (target) {
        router.push(target);
        return;
      }
      const pending = readPendingInvite();
      if (pending) {
        clearPendingInvite();
        router.push(acceptInvitePath(pending));
        return;
      }
      router.push("/app");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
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
      <label className="flex flex-col gap-1">
        <span>{t("auth.password")}</span>
        <Input
          type="password"
          required
          dir="ltr"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="text-left"
        />
      </label>
      {error ? <p className="text-danger">{error}</p> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t("common.loading") : t("auth.submitLogin")}
      </Button>
      <Link href="/forgot-password" className="text-accent underline">
        {t("auth.forgot")}
      </Link>
    </form>
  );
}
