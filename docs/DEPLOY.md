# DEPLOY.md — Production deployment notes (live server)

This document records the **live** production deployment state as of
2026-11-25. `OPS.md` is the general runbook; this file covers what was
actually done on the server, the one incident fixed there, and open TODOs.

## Live environment

| Item | Value |
|---|---|
| URL | `https://dong.cestmoi.ir` |
| Health | `GET /api/health` → `200 {"status":"ok","db":"up"}` |
| VPS | `46.8.69.30` (root over SSH, host name "Dong-NL") — note: `OPS.md` header still lists the older `46.8.103.55`; the 2026-11-25 deployment is on `46.8.69.30` |
| Code | `/opt/dong` |
| Compose | `/opt/dong/docker/compose.yml` (services: `app`, `worker`, `postgres`, `proxy`) |
| Deploy script | `/opt/dong/scripts/deploy.sh` |
| Deploy log | `/root/deploy-run.log` (runs inside tmux session `dong`) |
| TLS | Caddy + Let's Encrypt (HTTP-01); 80 → 443 redirect (308) |
| Migrations applied | `0001`–`0006` (applied on first deploy, 2026-11-25) |
| Email | SendPulse live (`EMAIL_PROVIDER=sendpulse`; ADR-002) |

The production server runs the Docker Compose stack from this repo.
Postgres is internal-only (no published port). The app has no host port;
Caddy proxies 80/443.

## Incident: broken Docker bridge (2026-11-25) — fixed

**Symptoms.** `npm ci` inside the Docker build hung on DNS (registry
unreachable from the build container). Inspection showed the host's Docker
bridges were dead: `docker0` and `br-*` interfaces DOWN / NO-CARRIER,
veth pairs without a bridge master.

**Root cause.** `/etc/netplan/99-custom.yaml` contained an `all:` stanza
whose DHCP requests broke Docker's bridge networking on this provider
(same bug as a previous VPS from the same provider).

**Fix (applied and verified on the server):**

1. `mv /etc/netplan/99-custom.yaml /root/99-custom.yaml.bak`
2. `printf 'network: {config: disabled}\n' > /etc/cloud/cloud.cfg.d/99-disable-network-config.cfg`
3. `reboot` (came back in 1–2 min, same IP; the base config lives in
   `50-cloud-init.yaml` and was untouched)
4. Verify: ping gateway + reach the Docker registry from a temporary
   `alpine` container — PASS

After the fix the build was green: `npm ci` in 67 s (608 packages),
migrations ran, health check 200, TLS certificate issued.

Revert artifacts, if ever needed: `/root/99-custom.yaml.bak` and
`/etc/cloud/cloud.cfg.d/99-disable-network-config.cfg`.

## Open TODOs

- **Remove the build-time `network: host` workaround.** The server-side
  `docker/compose.yml` (and/or the deploy invocation) uses
  `network_mode: host` for `app`/`worker` **only for the build step**,
  added as a workaround while the bridge was broken. Now that the bridge
  is healthy, this should be dropped and a full build re-verified on the
  default bridge (separate change — do not bundle with a feature deploy).
- **Production restore test** (still owed per `OPS.md` "Backups").
- Keep the repo's `docker/compose.yml` as the single source of truth —
  any server-side-only edit (like the `network: host` above) must be
  back-ported or documented here.

## Deploy update procedure (summary)

1. On the VPS: `cd /opt/dong && git pull`
2. `tmux new -s dong` → `./scripts/deploy.sh` (idempotent; takes a
   pre-deploy backup, builds, migrates, restarts, smoke-tests)
3. Verify: `curl -fsS https://dong.cestmoi.ir/api/health`
4. Log: `/root/deploy-run.log`
