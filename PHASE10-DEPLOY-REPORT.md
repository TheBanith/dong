# Phase 10 — Production Deployment Report (T10.4, on-server half)

Executed 2026-11-17. **Dong is live at https://dong.cestmoi.ir** —
deployed on Hadi's VPS (46.8.103.55, Tailscale 100.107.129.50,
hostname `nex628693125-6862646`, Ubuntu 22.04.4, 1 CPU / ~1 GB RAM /
9.4 GB disk) via `scripts/deploy.sh` + `docker/compose.yml`, exactly
as prepared in PHASE10-REPORT.md / docs/OPS.md. Access was SSH as root
over the tailnet (key auth).

Getting the stack up took four deploy attempts; three real defects
were found and fixed on the way (one host misconfiguration, two repo
bugs, one deploy-script race). All fixes are committed in the repo —
see "Repo changes" below. No production secrets appear in this report;
`.env` exists only on the server (mode 600).

## Server preparation

- **Swap**: created a 2 GB swapfile (`/swapfile`, persisted in
  `/etc/fstab`). Essential: the Next.js build peaked at ~1.0 GB of swap
  on top of the 957 MB RAM and completed with zero OOM kills.
- **Docker**: installed from Docker's official apt repo (jammy).
  Initially Docker CE **29.10.0** + Compose 5.7.1; during diagnosis it
  was downgraded to **Docker CE 28.5.2 + Compose 2.40.3** (and
  containerd.io 2.4.2) and kept there — a mature, widely-deployed
  release; see the networking defect below (the downgrade turned out
  not to be the fix, but there was no reason to churn a working box).
- **Firewall**: no ufw; iptables INPUT policy is ACCEPT (plus
  Tailscale's chains). Ports 80/443 were free and are published by the
  proxy container; nothing had to be opened. Port 22 left as-is.

## Defect 1 (host): netplan wildcard silently broke all Docker networking

The first build stalled forever in `npm ci`: the build container had
essentially no network (5 KB received, no connections). Diagnosis:
Docker created veth pairs for containers but **never enslaved them to
the bridge** (`bridge link` empty, `docker0` DOWN/no-carrier, ARP to
the gateway 100 % loss) — on both Docker 29.10.0 and 28.5.2, for the
default and user-defined bridges alike. Manually enslaving a veth
(`ip link set <veth> master docker0`) restored full connectivity
instantly, proving the datapath (NAT/FORWARD/DNS) was fine.

Root cause: the provider image ships `/etc/netplan/99-custom.yaml`
with a wildcard stanza (`match: name: "*"` → DHCP on **every**
ethernet interface), so systemd-networkd claimed `docker0` and every
veth Docker created (networkctl showed them stuck in "configuring")
and kept resetting their configuration, including bridge enslavement.

Fix (on the server): moved `/etc/netplan/99-custom.yaml` aside
(backup at `/root/99-custom.yaml.bak`), wrote
`/etc/cloud/cloud.cfg.d/99-disable-network-config.cfg` (the remedy
the cloud-init file itself suggests), `netplan apply`, restarted
Docker. After that, networkctl lists `docker0` as "unmanaged", veths
are enslaved automatically, and container networking (gateway, DNS,
HTTPS to registry.npmjs.org) works with no manual steps. eth0 remains
managed by the MAC-matched `/etc/netplan/50-cloud-init.yaml`.

## Deploy attempts

1. **Attempt 1** — blocked by Defect 1 (`npm ci` network stall).
   Killed and superseded.
2. **Attempt 2** — build succeeded (deps 90 s, `next build` ~205 s,
   no NODE_OPTIONS override needed thanks to swap), migrations ran,
   the stack came up and Caddy issued the Let's Encrypt certificate —
   but the **app container crash-looped**: `EACCES scandir
   /app/public/fonts`. The runner image runs as uid 1001 (`nextjs`);
   the `public/` copy in the Dockerfile had no `--chown` (unlike the
   standalone/static copies), and the build-context files carried
   restrictive modes from the rsync source, so the app user could not
   read its own public assets. Also, deploy.sh's smoke test fired 3 s
   after `up`, before the app had booted on this 1-CPU box, and
   reported a false failure.
3. **Attempt 3** — app booted and health was OK, but every
   group/expense endpoint returned **500**: `connect ECONNREFUSED
   127.0.0.1:5432`. Root cause chain: the repo had **no
   `.dockerignore`**, so the server `.env` was in the build context,
   got traced into the standalone image, and Next.js loaded it at
   runtime; its `APP_DATABASE_URL` placeholder points at
   `127.0.0.1`. Compose never set a real `APP_DATABASE_URL`, so the
   ADR-007 runtime pool (used by all domain transactions) dialled
   localhost, while auth (privileged pool, real env var) worked —
   which is why registration succeeded and groups failed. The
   migrations' `dong_app` grants had also been skipped because the
   role did not exist when migrations first ran (the grants are
   guarded by `IF EXISTS`, and the migration runner records files as
   applied). This is the OPS.md "compose role separation" item —
   it turned out to be a correctness fix, not just hardening.
4. **Attempt 4 (final)** — with the fixes below, and after a
   **pre-launch database reset** (dropped only the `postgres_data`
   volume; the DB contained nothing but the attempt-2/3 smoke-test
   account created minutes earlier — no real user has ever been able
   to register, since registration email cannot deliver yet), the
   deploy ran end-to-end: role created → migrations applied with
   grants → stack up → smoke tests green. One race surfaced and was
   fixed in the script: on first init, Postgres' temporary init
   server makes `pg_isready` succeed and then restarts, so the
   role-ensure `psql` could hit a vanishing socket — it now retries.

## Repo changes (committed: "Phase 10: deploy fixes for production VPS")

- `docker/Dockerfile` — `COPY --from=builder --chown=nextjs:nodejs
  /app/public ./public` (was the only copy without `--chown`).
- `.dockerignore` (new) — excludes `.env*` (except `.env.example`),
  `.git`, `node_modules`, `.next`, test artifacts, `backups/`,
  `storage/`. Keeps secrets out of image layers and stops Next.js
  from loading a context `.env` at runtime.
- `docker/compose.yml` — app service now receives
  `APP_DATABASE_URL=postgres://dong_app:${APP_DB_PASSWORD}@postgres:5432/...`
  (ADR-007 role separation, previously documented as a known gap).
  The worker intentionally keeps only the privileged `DATABASE_URL`
  (the outbox has no `dong_app` grants by design).
- `scripts/deploy.sh` —
  - generates `APP_DB_PASSWORD` on first `.env` bootstrap, and into
    an existing `.env` when missing/placeholder;
  - new step between Postgres startup and migrations: idempotently
    create/refresh the `dong_app` role (LOGIN NOBYPASSRLS, password
    from `.env`, never echoed) with a retry loop for the init-server
    restart race;
  - smoke test now retries `/api/health` for ~60 s instead of a
    single check 3 s after `up`.
- `.env.example` — documents `APP_DB_PASSWORD`.
- `docs/OPS.md` — the "known gap" paragraph replaced with the wired
  role-separation description and the `.dockerignore` lesson.

Sandbox-side (not repo): the local SSH-over-Tailscale relay helper
`~/.ssh/ts_connect.py` needed a non-blocking-send fix before
rsync/large transfers would pass through it.

## Verification evidence

- `docker compose ps`: **postgres Up (healthy), app Up, worker Up,
  proxy Up**; zero `"level":"error"` lines in app/worker logs since
  the final deploy.
- TLS: `https://dong.cestmoi.ir/` → **200**; `http://` → **308** to
  HTTPS. Certificate: **Let's Encrypt (CN=YE2)**, subject
  `dong.cestmoi.ir`, valid **2026-11-17 → 2027-02-15**, chain verifies
  (curl `ssl_verify_result: 0`). Caddy auto-TLS via the HTTP-01
  challenge against live DNS.
- `/api/health` → `{"status":"ok","db":"up",...}` from the server,
  and from an independent network path (the Muse sandbox over the
  public internet): home 200, health ok.
- RLS wiring: app container env contains both `DATABASE_URL` and
  `APP_DATABASE_URL`; **no `.env` file exists inside the app image**;
  roles: `dong` (owner) and `dong_app` with `rolbypassrls = false`;
  `dong_app` holds **63 table grants** (applied by the migrations
  once the role existed).
- **Full API smoke test against production** (user
  `smoke-test@example.com`, display name "Smoke Test" — left in the
  production DB as the documented smoke artifact):
  register/request **200** → registration token read from
  `email_outbox` (no Mailjet keys yet, so mail does not deliver —
  expected; the worker processed the outbox row through the Fake
  adapter, status `SENT`) → register/complete **201** → login
  **200** with session cookie → group `dc9e28a5-…` created → guest
  member added → expense **201** (100,000 Toman, EQUAL, owner pays)
  → balances: **owner +50,000 / guest −50,000 / total 0** — the
  finance core behaving exactly as specified, under RLS, in
  production.

## Backup + restore test (the owed T10.4 item) ✅

- Backup produced with the OPS.md command:
  `backups/dong-20261117.sql.gz` (17,420 bytes, `gzip -t` OK);
  deploy.sh also wrote a pre-deploy backup on the final run.
- Restored into a scratch database `dong_restore_check` on the same
  Postgres with `ON_ERROR_STOP=1` — clean. **Row counts matched
  production exactly**: users 1, groups 1, group_members 2,
  expenses 1, expense_payers 1, expense_splits 2, settlements 0,
  email_outbox 1. Scratch DB dropped afterwards.
- Daily cron installed from docs/OPS.md (03:15, 30-day retention;
  the installed crontab was byte-checked and the command shape
  dry-run verified). **Off-server copy is NOT set up** — per the
  runbook that destination is the owner's choice; until it exists,
  backups protect against data corruption, not against losing the
  VPS.

## Resources

- Build on the VPS: `npm ci` ~90 s; `next build` ~100–205 s; peak
  swap use ~1.0 GB (2 GB swapfile), no OOM kills, no
  `NODE_OPTIONS` override required.
- Runtime footprint: full stack ≈ 430 MB RAM used of 957 MB.
- Disk after `docker builder prune` + dangling-image prune:
  **1.9 GB free** of 9.4 GB (images 1.34 GB; ~190 MB of build cache
  deliberately kept so the next deploy reuses the deps layer).

## Deviations & notes

- Docker kept at **28.5.2 / Compose 2.40.3** (downgraded from
  29.10.0 during the Defect-1 diagnosis; 29.x would very likely work
  now that networkd is out of the way, but the box was not churned
  again once healthy).
- The pre-launch **database reset** described above (only the
  smoke-test account from the failed attempts was lost; it was
  recreated by the final smoke test).
- Smoke-test data (`smoke-test@example.com`, "Smoke Test Group",
  one 100,000-Toman expense) intentionally **left in production**
  as the verification artifact; no financial rows were hand-deleted.
- Server-side operator artifacts: `/root/deploy*.log`,
  `/root/build4.log`, `/root/install-docker.log`,
  `/root/downgrade-docker.log`, `/root/smoke-test.sh`,
  `/root/backup-restore-test.sh`, `/root/99-custom.yaml.bak`.

## Still pending (unchanged, owner-side)

- **Mailjet keys (T1.9)** — until `MAILJET_API_KEY` /
  `MAILJET_API_SECRET` / `MAIL_FROM` are entered into the server
  `.env` (secure channel only) and the stack restarted, email runs
  on the Fake adapter: outbox rows are written and marked sent, but
  nothing reaches a mailbox, so **public self-registration cannot
  complete** (the confirmation link never arrives). Everything else
  works.
- **Off-server backup destination** (owner's choice, see above).
- Testcontainers suite has still never run; the VPS could now host
  it if ever wanted. Dark mode (T10.5, optional) remains skipped.

## Addendum — 2026-11-17: landing CTAs + privacy page

Two small production fixes shipped the same day, after the owner
opened the live site and hit a dead end:

1. **Landing page had no links** (commit `575c708`). `src/app/page.tsx`
   was a static hero with no route to the app. Added two CTA buttons
   under the tagline — «ورود» → `/login` (primary, the app's teal
   button style) and «ساخت حساب» → `/register` (secondary outline) —
   plus a small «حریم خصوصی» footer link. New i18n keys
   `app.loginCta` / `app.registerCta`; hero copy unchanged.
2. **Privacy policy page** (commit `30e300c`), needed to unblock the
   owner's Mailjet activation (a privacy-policy URL is required).
   New static RTL route `/privacy` in the app's style: what data is
   collected (email, display name, group/expense data), purpose
   (operating the service), no sale/sharing with third parties,
   transactional email via the email provider, retention (account
   data while the account exists; financial records kept as group
   history by design), and user rights via the app operator (no
   invented contact address). Dated ۲۶ آبان ۱۴۰۵ (17 November 2026).
   All strings under the `privacy` section of `src/i18n/fa.json`.

**Verification before each deploy:** build, typecheck, lint green;
vitest 284 passed / 1 skipped; Playwright E2E 9 passed / 1 skipped
(receipt-scan skip per DEC-2026-11-16-A) — identical for both commits.

**Redeploys:** repo rsynced to `/opt/dong` (`.env`, `node_modules`,
`backups` excluded — the server `.env` was never touched) and
`scripts/deploy.sh` run on the VPS for each commit; both runs ended
with `== deploy OK ==` and took a pre-deploy backup. (One false start:
the privacy redeploy was first launched without `cd /opt/dong` and
exited immediately with "No such file or directory"; relaunched
correctly, no impact on the running stack.)

**Verified from the public internet after the final deploy:**
`GET /` → 200 with `href="/login"`, `href="/register"` and
`href="/privacy"` in the HTML; `/login`, `/register`, `/privacy`
→ 200 (privacy page renders «حریم خصوصی» and the ۲۶ آبان ۱۴۰۵ date);
`/api/health` → `{"status":"ok","db":"up"}`.
