"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { t } from "@/i18n";

export default function LogoutButtons() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function call(path: string) {
    setBusy(true);
    try {
      await fetch(path, { method: "POST" });
    } finally {
      setBusy(false);
      router.push("/login");
    }
  }

  return (
    <div className="flex gap-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => call("/api/v1/auth/logout")}
        className="rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-50"
      >
        {t("auth.logout")}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => call("/api/v1/auth/logout-all")}
        className="rounded-lg border border-teal-700 px-4 py-2 text-teal-800 disabled:opacity-50"
      >
        {t("auth.logoutAll")}
      </button>
    </div>
  );
}
