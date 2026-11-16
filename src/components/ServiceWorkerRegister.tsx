"use client";

import { useEffect } from "react";

/** Registers the basic PWA service worker (see public/sw.js — it never caches API/financial data). */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // PWA installability is best-effort in Phase 0; ignore failures.
      });
    }
  }, []);
  return null;
}
