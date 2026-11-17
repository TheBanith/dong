"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui";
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
      <Button type="button" disabled={busy} onClick={() => call("/api/v1/auth/logout")}>
        {t("auth.logout")}
      </Button>
      <Button
        type="button"
        disabled={busy}
        variant="outlineAccent"
        onClick={() => call("/api/v1/auth/logout-all")}
      >
        {t("auth.logoutAll")}
      </Button>
    </div>
  );
}
