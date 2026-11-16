"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { NOTIFICATION_TYPES } from "@/db/schema/notifications";
import { t } from "@/i18n";
import type {
  NotificationPreferences,
  NotificationType,
} from "@/modules/notifications/service";

interface Props {
  initial: NotificationPreferences;
}

const primaryBtn = "rounded-lg bg-teal-700 px-4 py-2 text-sm text-white disabled:opacity-50";

/**
 * Notification preferences (T9.3): master switches + a per-type grid of
 * in-app / email toggles. Saves with PUT /notification-preferences
 * (partial, merge semantics) — only changed fields are sent.
 */
export default function NotificationPreferencesForm({ initial }: Props) {
  const router = useRouter();
  const [inappMaster, setInappMaster] = useState(initial.inapp_enabled);
  const [emailMaster, setEmailMaster] = useState(initial.email_enabled);
  const [inapp, setInapp] = useState(initial.inapp);
  const [email, setEmail] = useState(initial.email);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function diffMap(
    before: Record<NotificationType, boolean>,
    after: Record<NotificationType, boolean>,
  ): Partial<Record<NotificationType, boolean>> {
    const out: Partial<Record<NotificationType, boolean>> = {};
    for (const type of NOTIFICATION_TYPES) {
      if (before[type] !== after[type]) out[type] = after[type];
    }
    return out;
  }

  async function onSave() {
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      const res = await fetch("/api/v1/notification-preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(inappMaster !== initial.inapp_enabled ? { inapp_enabled: inappMaster } : {}),
          ...(emailMaster !== initial.email_enabled ? { email_enabled: emailMaster } : {}),
          inapp: diffMap(initial.inapp, inapp),
          email: diffMap(initial.email, email),
        }),
      });
      if (!res.ok) throw new Error("request_failed");
      setSaved(true);
      router.refresh();
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  const checkbox = "h-4 w-4 accent-teal-700";

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4">
      <h2 className="text-lg font-semibold">{t("notifications.preferencesTitle")}</h2>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className={checkbox}
          checked={inappMaster}
          onChange={(e) => setInappMaster(e.target.checked)}
        />
        {t("notifications.inappMaster")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className={checkbox}
          checked={emailMaster}
          onChange={(e) => setEmailMaster(e.target.checked)}
        />
        {t("notifications.emailMaster")}
      </label>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-zinc-600">
            <th className="py-1 text-start font-medium"></th>
            <th className="py-1 text-start font-medium">{t("notifications.inappColumn")}</th>
            <th className="py-1 text-start font-medium">{t("notifications.emailColumn")}</th>
          </tr>
        </thead>
        <tbody>
          {NOTIFICATION_TYPES.map((type) => (
            <tr key={type} className="border-t border-zinc-100">
              <td className="py-2">{t(`notifications.types.${type}`)}</td>
              <td className="py-2">
                <input
                  type="checkbox"
                  className={checkbox}
                  checked={inapp[type]}
                  onChange={(e) => setInapp((m) => ({ ...m, [type]: e.target.checked }))}
                />
              </td>
              <td className="py-2">
                <input
                  type="checkbox"
                  className={checkbox}
                  checked={email[type]}
                  onChange={(e) => setEmail((m) => ({ ...m, [type]: e.target.checked }))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {saved ? <p className="text-sm text-teal-800">{t("notifications.saved")}</p> : null}
      <div>
        <button type="button" className={primaryBtn} disabled={busy} onClick={onSave}>
          {t("common.save")}
        </button>
      </div>
    </section>
  );
}
