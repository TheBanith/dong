"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { t } from "@/i18n";

interface Props {
  groupId: string;
  memberId: string;
  memberRole: string;
  memberStatus: string;
  /** The viewing user's role in this group. */
  myRole: string;
  isSelf: boolean;
}

/** Owner/Admin member-management controls (role change, deactivate, transfer). */
export default function MemberActions({
  groupId,
  memberId,
  memberRole,
  memberStatus,
  myRole,
  isSelf,
}: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const iAmOwner = myRole === "OWNER";
  const iAmAdminPlus = myRole === "OWNER" || myRole === "ADMIN";
  if (memberRole === "OWNER" || memberStatus === "INACTIVE") return null;
  if (!iAmAdminPlus) return null;

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
      setBusy(false);
    }
  }

  const btn = "rounded-lg border border-zinc-300 px-3 py-1 text-sm disabled:opacity-50";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {iAmOwner && memberRole === "MEMBER" ? (
        <button
          type="button"
          disabled={busy}
          className={btn}
          onClick={() =>
            call(`/api/v1/groups/${groupId}/members/${memberId}/role`, "PUT", { role: "ADMIN" })
          }
        >
          {t("members.makeAdmin")}
        </button>
      ) : null}
      {iAmOwner && memberRole === "ADMIN" ? (
        <button
          type="button"
          disabled={busy}
          className={btn}
          onClick={() =>
            call(`/api/v1/groups/${groupId}/members/${memberId}/role`, "PUT", { role: "MEMBER" })
          }
        >
          {t("members.makeMember")}
        </button>
      ) : null}
      {iAmOwner && !isSelf ? (
        <button
          type="button"
          disabled={busy}
          className={btn}
          onClick={() =>
            call(`/api/v1/groups/${groupId}/transfer-ownership`, "POST", { member_id: memberId })
          }
        >
          {t("members.transferOwnership")}
        </button>
      ) : null}
      {!isSelf ? (
        <button
          type="button"
          disabled={busy}
          className={btn}
          onClick={() => call(`/api/v1/groups/${groupId}/members/${memberId}/deactivate`, "POST")}
        >
          {t("members.deactivate")}
        </button>
      ) : null}
      {error ? <p className="w-full text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
