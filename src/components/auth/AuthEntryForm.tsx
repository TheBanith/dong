"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";
import {
  acceptInvitePath,
  clearPendingInvite,
  readPendingInvite,
  rememberPendingInvite,
} from "@/lib/pending-invite";
import { safeRelativeNext } from "@/lib/safe-next";

type Step = "email" | "login" | "register";

/**
 * Unified auth entry (router auth, DEC-2026-11-18-A) — one component
 * behind both /login and /register:
 *  1. the user enters their email;
 *  2. POST /auth/lookup routes them — existing account → password step
 *     (login), new email → name + password step, and the account is
 *     created immediately with a session (no verification email).
 * When the email arrives pre-filled (invite doors, ?email=), the lookup
 * runs on mount so the user lands directly on the right step. After a
 * successful login OR registration the redirect honours, in order: a
 * safe `next`, an invite carried into the entry, a browser-remembered
 * pending invite, else /app.
 */
export default function AuthEntryForm({
  next,
  initialEmail,
  inviteToken,
}: {
  next?: string | null;
  initialEmail?: string;
  inviteToken?: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(initialEmail ?? "");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Starts busy when the email arrives pre-filled: the auto-lookup
  // below routes to the right step before the user can submit.
  const [busy, setBusy] = useState(() => Boolean(initialEmail));
  const autoLookupStarted = useRef(false);

  // An invite carried into the entry is remembered in this browser as
  // the fallback carry (the primary carries are ?invite= / next).
  useEffect(() => {
    if (inviteToken) rememberPendingInvite(inviteToken);
  }, [inviteToken]);

  function redirectAfterAuth() {
    const target = safeRelativeNext(next);
    if (target) {
      router.push(target);
      return;
    }
    const pending = inviteToken ?? readPendingInvite();
    clearPendingInvite();
    router.push(pending ? acceptInvitePath(pending) : "/app");
  }

  /** Lookup → route to the login or register step. Returns false on error. */
  async function routeByEmail(value: string): Promise<boolean> {
    const res = await fetch("/api/v1/auth/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: value }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setError(data?.error?.message ?? t("common.error"));
      return false;
    }
    setStep(data.exists ? "login" : "register");
    return true;
  }

  // Pre-filled email (invite doors): skip the email step automatically.
  useEffect(() => {
    if (autoLookupStarted.current) return;
    autoLookupStarted.current = true;
    if (!initialEmail) return;
    void (async () => {
      try {
        await routeByEmail(initialEmail);
      } catch {
        setError(t("common.error"));
      } finally {
        setBusy(false);
      }
    })();
  }, [initialEmail]);

  async function onEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await routeByEmail(email);
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function onLoginSubmit(e: React.FormEvent) {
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
      redirectAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function onRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, display_name: displayName, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        // The account appeared between lookup and submit (registered in
        // another tab, or the lookup raced): route to the login step
        // with the explanation instead of a dead-end error.
        if (data?.error?.code === "EMAIL_TAKEN") {
          setPassword("");
          setError(data.error.message ?? t("errors.emailTaken"));
          setStep("login");
          return;
        }
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      redirectAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  function backToEmailStep() {
    setStep("email");
    setPassword("");
    setError(null);
  }

  if (step === "email") {
    return (
      <form onSubmit={onEmailSubmit} className="flex flex-col gap-4">
        <p className="text-muted">{t("auth.entryHint")}</p>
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
          {busy ? t("common.loading") : t("auth.continue")}
        </Button>
      </form>
    );
  }

  const emailSummary = (
    <div className="flex flex-col gap-1">
      <p className="text-muted">
        {t("auth.email")}: <span dir="ltr">{email}</span>
      </p>
      <button
        type="button"
        onClick={backToEmailStep}
        className="self-start text-accent underline"
      >
        {t("auth.useDifferentEmail")}
      </button>
    </div>
  );

  if (step === "login") {
    return (
      <form onSubmit={onLoginSubmit} className="flex flex-col gap-4">
        {emailSummary}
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

  return (
    <form onSubmit={onRegisterSubmit} className="flex flex-col gap-4">
      {emailSummary}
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
        {busy ? t("common.loading") : t("auth.submitCreate")}
      </Button>
    </form>
  );
}
