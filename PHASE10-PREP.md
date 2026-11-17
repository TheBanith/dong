# Phase 10 — Pre-flight (prepared 2026-11-17, before VPS access)

> **Resolved (2026-11-17):** deployment is DONE — see
> PHASE10-DEPLOY-REPORT.md. Dong is live at https://dong.cestmoi.ir.
> The Tailscale blocker below was cleared the same day; the Mailjet
> questions in this file are still open (T1.9).

> **Status update (2026-11-17, Phase 10 local prep — see
> PHASE10-REPORT.md):** the local half of Phase 10 is DONE: Caddyfile
> TLS fix (validated with the real Caddy binary), the Playwright E2E
> harness (9 passed, 1 skipped-by-design — the Financial-Gate gap is
> closed), the T10.1 security review (two fixes applied), the T10.2
> load test (one real consistency bug found and fixed), and deploy
> tooling (`scripts/deploy.sh` + `docs/OPS.md`). What remains is only
> the on-server half: run deploy.sh on the VPS (needs the Tailscale
> access below), the production backup restore test, and T1.9 Mailjet
> (questions below). This file remains the record of the blockers;
> PHASE10-REPORT.md is the record of the work.

Status snapshot: all buildable v1 features are done (Phases 0–9, 283 tests
passing, 12 commits, working tree clean, HEAD `83d0210`). This file is
preparation only — no Phase 10 work has started, and nothing here changes
the app. It exists so that once VPS access lands, deployment can start
without another round of questions.

## Blockers (all in Hadi's court)

1. **VPS access — Tailscale IP still missing.** Direct SSH to 46.8.103.55:22
   is reset by Muse's sandbox gateway and web ports time out (checked
   2026-11-16 22:07). Proposed workaround, already sent to Hadi:
   install/join Tailscale on the VPS, add Muse's SSH key for root, and send
   the VPS's Tailscale IP (`100.x.x.x`) or MagicDNS name. No reply yet.
2. **Mailjet verification (T1.9)** — still blocked on Hadi describing the
   account state. See "Mailjet — what to send" below.
3. **Receipt scanning (007)** — parked by Hadi's decision until he picks an
   AI provider (DEC-2026-11-16-A). Not a Phase 10 blocker.

## What Hadi runs on the VPS (already sent 2026-11-16, repeated here)

```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up
mkdir -p ~/.ssh && echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM1ZXoL83Uy1RD3CdpMTYerUnd1FCIjgqQyb6k8t7T8o hatch" >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
```

Plus, before Muse connects, useful to know from the VPS:
`docker --version`, `docker compose version`, free disk (`df -h`),
and whether DNS for `dong.cestmoi.ir` already points at 46.8.103.55.

## Known Phase 10 work items (from docs/tasks.md T10.1–T10.5)

- **T10.1 Security review** — permission matrix, rate limit, headers, CSRF,
  logs. (Headers already partly in place: Caddyfile sets HSTS,
  nosniff, same-origin referrer — but see TLS note below.)
- **T10.2 Light load test + balance/report query optimisation.**
- **T10.3 Full E2E, mobile/desktop, RTL + accessibility.** Gap carried
  from the Financial Gate: **no Playwright E2E harness exists yet**
  (`tests/e2e/` is empty, Playwright is not in `package.json`; flows are
  covered only by HTTP-level tests + production-build walkthrough).
  Testcontainers also never ran (no Docker on this VM) — the first
  `docker compose up` anywhere will be on the VPS or Hadi's machine.
- **T10.4 Deploy on the Iran server, TLS, automatic backup + trial
  restore, alerts.** Concrete config gap found while preparing this file:
  `docker/proxy/Caddyfile` currently serves `:80` only with a comment
  saying "Replace the site address with the real domain in production".
  Phase 10 must change it to `dong.cestmoi.ir` so Caddy issues TLS
  automatically. `docker/compose.yml` itself is written (proxy/app/worker/
  postgres, Postgres not published) but **never verified** with
  `docker compose up`.
- **T10.5 Dark mode (optional), ops docs (README, backup/restore runbook).**
  Backup script already verified in Phase 0 (T0.8); a production restore
  test is still owed.

## Environment the server will need (names only — no secrets here)

From `.env.example`: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`DATABASE_URL` (privileged owner role), `APP_DATABASE_URL` (app role,
NOBYPASSRLS), `APP_BASE_URL=https://dong.cestmoi.ir`,
`MAILJET_API_KEY`, `MAILJET_API_SECRET`, `MAIL_FROM` /
`MAILJET_FROM_EMAIL`, `AUTH_SECRET` (long random value), plus
`STORAGE_DRIVER` / `AI_PROVIDER` (both deferred/optional for v1).

## Mailjet — what to send Muse (one message is enough)

Hadi asked for help verifying the Mailjet account (DEC-2026-11-16-B).
Muse still needs to know which of these it is — no keys or passwords,
just the state:

1. Has the account itself been created, and is it asking for **account /
   identity activation**, or is the account active and it is asking to
   verify a **sender address / domain**?
2. If sender/domain: which email or domain, and what does the Mailjet
   dashboard show for it (e.g. "pending", "SPF/DKIM missing", or an error
   message — copy the exact wording)?
3. Is there a sender email Hadi can receive mail at right now, to click a
   verification link?

With those three answers, T1.9 (send one real email through the Mailjet
adapter and confirm delivery) can be attempted as soon as the app is
deployed — or earlier from a local run if keys are supplied through the
secure channel, never in chat.
