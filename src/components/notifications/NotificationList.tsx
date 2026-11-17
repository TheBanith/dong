"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui";
import { t } from "@/i18n";
import { toFaDigits } from "@/lib/digits";
import type { PublicNotification } from "@/modules/notifications/service";

interface Props {
  initialNotifications: PublicNotification[];
  initialUnreadCount: number;
  /** group_id → group name, for context in the cross-group list. */
  groupNames: Record<string, string>;
}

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
        <p className="text-sm text-muted">
          {toFaDigits(unread)} {t("notifications.unreadCount")}
        </p>
        <Button
          type="button"
          className="text-sm"
          disabled={busy || unread === 0}
          onClick={() =>
            markRead({ all: true }, () =>
              setItems((xs) => xs.map((x) => ({ ...x, is_read: true }))),
            )
          }
        >
          {t("notifications.markAllRead")}
        </Button>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {items.length === 0 ? (
        <p className="text-muted">{t("notifications.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <li
              key={n.id}
              className={`flex items-start justify-between gap-3 rounded-card border px-4 py-3 shadow-card ${
                n.is_read ? "border-border bg-surface" : "border-accent bg-accent-soft"
              }`}
            >
              <div className="flex flex-col gap-1">
                <span className="font-medium">
                  {t(`notifications.types.${n.type}`)}
                  {groupNames[n.group_id] ? (
                    <span className="text-sm font-normal text-muted">
                      {" "}
                      · {groupNames[n.group_id]}
                    </span>
                  ) : null}
                </span>
                <span className="text-sm">{n.summary}</span>
                <span className="text-xs text-faint">{formatDateTime(n.created_at)}</span>
              </div>
              {n.is_read ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    markRead({ ids: [n.id] }, () =>
                      setItems((xs) =>
                        xs.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)),
                      ),
                    )
                  }
                >
                  {t("notifications.markRead")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
