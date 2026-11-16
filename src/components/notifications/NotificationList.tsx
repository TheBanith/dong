"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { t } from "@/i18n";
import type { PublicNotification } from "@/modules/notifications/service";

interface Props {
  initialNotifications: PublicNotification[];
  initialUnreadCount: number;
  /** group_id → group name, for context in the cross-group list. */
  groupNames: Record<string, string>;
}

const btn = "rounded-lg border border-zinc-300 px-3 py-1 text-sm disabled:opacity-50";
const primaryBtn = "rounded-lg bg-teal-700 px-4 py-2 text-sm text-white disabled:opacity-50";

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Tehran",
  }).format(new Date(iso));
}

/**
 * Notifications list (T9.3): newest first, unread rows highlighted,
 * per-item and mark-all-read actions against POST /notifications/read.
 */
export default function NotificationList({
  initialNotifications,
  initialUnreadCount,
  groupNames,
}: Props) {
  const router = useRouter();
  const [items, setItems] = useState(initialNotifications);
  const [unread, setUnread] = useState(initialUnreadCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function markRead(body: { ids?: string[]; all?: boolean }, apply: () => void) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("request_failed");
      const data = (await res.json()) as { updated: number };
      if (data.updated > 0) {
        apply();
        setUnread((u) => Math.max(0, u - data.updated));
      }
      router.refresh();
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-zinc-600">
          {unread} {t("notifications.unreadCount")}
        </p>
        <button
          type="button"
          className={primaryBtn}
          disabled={busy || unread === 0}
          onClick={() =>
            markRead({ all: true }, () => setItems((xs) => xs.map((x) => ({ ...x, is_read: true }))))
          }
        >
          {t("notifications.markAllRead")}
        </button>
      </div>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {items.length === 0 ? (
        <p className="text-zinc-600">{t("notifications.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <li
              key={n.id}
              className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 ${
                n.is_read ? "border-zinc-200" : "border-teal-300 bg-teal-50"
              }`}
            >
              <div className="flex flex-col gap-1">
                <span className="font-medium">
                  {t(`notifications.types.${n.type}`)}
                  {groupNames[n.group_id] ? (
                    <span className="text-sm font-normal text-zinc-600">
                      {" "}
                      · {groupNames[n.group_id]}
                    </span>
                  ) : null}
                </span>
                <span className="text-sm text-zinc-700">{n.summary}</span>
                <span className="text-xs text-zinc-500">{formatDateTime(n.created_at)}</span>
              </div>
              {n.is_read ? null : (
                <button
                  type="button"
                  className={btn}
                  disabled={busy}
                  onClick={() =>
                    markRead({ ids: [n.id] }, () =>
                      setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, is_read: true } : x))),
                    )
                  }
                >
                  {t("notifications.markRead")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
