"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button, buttonClassName } from "@/components/ui";
import { t } from "@/i18n";
import {
  acceptInvitePath,
  clearPendingInvite,
  readPendingInvite,
  rememberPendingInvite,
} from "@/lib/pending-invite";

interface InvitationPreview {
  group_id: string;
  group_name: string;
  email: string;
}

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loggedOut"; preview: InvitationPreview }
  | { kind: "joining"; preview: InvitationPreview }
  | { kind: "joined"; groupId: string }
  | { kind: "alreadyMember"; preview: InvitationPreview }
  | { kind: "acceptError"; preview: InvitationPreview; message: string };

/**
 * Seamless invite landing (GRP-4/5): the page first previews the token
 * (never consuming it), then branches on auth state —
 *  · logged out → a welcome with two doors (create account / log in),
 *    both carrying the invitation through the auth detour;
 *  · logged in → the invitation is accepted automatically, no click.
 * The old dead end ("log in, then click the email link again") is gone:
 * the token is carried into the unified auth entry (?invite=), back via
 * the login `next` parameter, and by a browser-side fallback
 * (pending-invite).
 */
export default function AcceptInviteForm({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const previewRef = useRef<InvitationPreview | null>(null);
  const startedRef = useRef(false);

  const attemptAccept = useCallback(async () => {
    const preview = previewRef.current;
    if (!preview) return;
    setPhase({ kind: "joining", preview });
    try {
      const res = await fetch("/api/v1/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        clearPendingInvite();
        setPhase({ kind: "joined", groupId: data.group_id });
        return;
      }
      if (res.status === 401) {
        // The session vanished between the probe and the accept: fall
        // back to the two doors instead of an error.
        setPhase({ kind: "loggedOut", preview });
        return;
      }
      const code = data?.error?.code as string | undefined;
      if (code === "ALREADY_MEMBER") {
        clearPendingInvite();
        setPhase({ kind: "alreadyMember", preview });
        return;
      }
      if (code === "TOKEN_USED") {
        // Possibly our own earlier attempt (second tab, double submit):
        // if the group opens for us, we are already in.
        const groupRes = await fetch(`/api/v1/groups/${preview.group_id}`);
        if (groupRes.ok) {
          clearPendingInvite();
          setPhase({ kind: "joined", groupId: preview.group_id });
          return;
        }
      }
      setPhase({
        kind: "acceptError",
        preview,
        message: data?.error?.message ?? t("common.error"),
      });
    } catch {
      setPhase({ kind: "acceptError", preview, message: t("common.error") });
    }
  }, [token]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      try {
        const pres = await fetch(
          `/api/v1/invitations/preview?token=${encodeURIComponent(token)}`,
        );
        const pdata = await pres.json().catch(() => null);
        if (!pres.ok) {
          // A dead token (invalid / used / expired) also retires any
          // browser-side copy of it, so it cannot hijack a later login.
          if (readPendingInvite() === token) clearPendingInvite();
          setPhase({
            kind: "error",
            message: pdata?.error?.message ?? t("common.error"),
          });
          return;
        }
        const preview = pdata as InvitationPreview;
        previewRef.current = preview;
        rememberPendingInvite(token);
        const me = await fetch("/api/v1/me");
        if (!me.ok) {
          setPhase({ kind: "loggedOut", preview });
          return;
        }
        await attemptAccept();
      } catch {
        const preview = previewRef.current;
        if (preview) {
          setPhase({ kind: "acceptError", preview, message: t("common.error") });
        } else {
          setPhase({ kind: "error", message: t("common.error") });
        }
      }
    })();
  }, [token, attemptAccept]);

  if (phase.kind === "loading" || phase.kind === "joining") {
    return (
      <p className="text-muted">
        {phase.kind === "joining" ? t("invite.joining") : t("common.loading")}
      </p>
    );
  }

  if (phase.kind === "error") {
    return (
      <div className="flex flex-col gap-3">
        <p className="rounded-card bg-danger-soft p-4 text-danger">{phase.message}</p>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  if (phase.kind === "loggedOut") {
    const { preview } = phase;
    return (
      <div className="flex flex-col gap-4">
        <p className="text-lg font-semibold">
          {t("invite.invitedTo").replace("{group}", preview.group_name)}
        </p>
        <p className="text-muted">{t("invite.welcomeHint")}</p>
        <Link
          href={`/register?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(preview.email)}`}
          className={buttonClassName({ size: "lg" })}
        >
          {t("invite.createAndJoin")}
        </Link>
        <Link
          href={`/login?next=${encodeURIComponent(acceptInvitePath(token))}`}
          className={buttonClassName({ variant: "outline", size: "lg" })}
        >
          {t("invite.haveAccount")}
        </Link>
      </div>
    );
  }

  if (phase.kind === "joined") {
    return (
      <div className="flex flex-col gap-3">
        <p className="rounded-card bg-accent-soft p-4">{t("invite.joined")}</p>
        <Link href={`/app/groups/${phase.groupId}`} className="text-accent underline">
          {t("invite.openGroup")} ←
        </Link>
      </div>
    );
  }

  if (phase.kind === "alreadyMember") {
    return (
      <div className="flex flex-col gap-3">
        <p className="rounded-card bg-accent-soft p-4">{t("errors.alreadyMember")}</p>
        <Link
          href={`/app/groups/${phase.preview.group_id}`}
          className="text-accent underline"
        >
          {t("invite.openGroup")} ←
        </Link>
      </div>
    );
  }

  // acceptError: transient failure — offer the manual accept as retry.
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-card bg-danger-soft p-4 text-danger">{phase.message}</p>
      <Button type="button" onClick={() => void attemptAccept()}>
        {t("invite.accept")}
      </Button>
    </div>
  );
}
