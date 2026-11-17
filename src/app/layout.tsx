import type { Metadata, Viewport } from "next";

import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import { TileDefs } from "@/components/ui";
import { t } from "@/i18n";

import "./globals.css";

export const metadata: Metadata = {
  title: t("app.name"),
  description: t("app.tagline"),
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  /* Deep lapis — the tile ground of the کاشی identity (R5). */
  themeColor: "#0f2c42",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fa" dir="rtl" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        {/* Tilework pattern library (R5): one hidden defs block that
            TileBand / GhostField fills reference by id. */}
        <TileDefs />
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
