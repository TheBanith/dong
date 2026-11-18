import type { NextConfig } from "next";

/**
 * Baseline security headers on the app itself (Phase 10, T10.1) — defence
 * in depth alongside the Caddy proxy headers (docker/proxy/Caddyfile):
 * the app must stay safe even when reached without the proxy (local dev,
 * health checks, a future proxy change). CSP is intentionally NOT set
 * here: Next injects inline runtime scripts, so a strict CSP needs a
 * nonce pipeline; it is listed as a recommendation in PHASE10-REPORT.md.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // HSTS is only meaningful over HTTPS; browsers ignore it on plain HTTP,
  // and Caddy sets the same value at the edge in production.
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  // Type safety is enforced by `npm run typecheck` in the local test
  // pipeline before every deploy; the production image build skips tsc
  // because the 1GB VPS cannot run it (see ROUTER-AUTH-REPORT.md).
  typescript: { ignoreBuildErrors: true },
  // Required for the Docker standalone image (plan §2, task T0.2).
  output: "standalone",
  // Do not advertise the framework in responses (T10.1).
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
