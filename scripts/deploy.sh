#!/usr/bin/env bash
# Dong — production deploy (task T10.4). Run ON the VPS, from anywhere:
#   scripts/deploy.sh
# Idempotent: safe to re-run for updates. It never overwrites an existing
# .env and never prints secret values.
#
# What it does:
#   1. Checks prerequisites (docker + compose v2, curl, openssl).
#   2. Bootstraps .env from .env.example on first run, generating the
#      Postgres password and AUTH_SECRET ON THE SERVER (openssl rand).
#      Mailjet keys are NOT generated — fill them in .env by hand (via a
#      secure channel, never chat/git) or email stays on the Fake adapter.
#   3. Takes a pre-deploy database backup when Postgres is already up.
#   4. Builds images, starts Postgres, runs ALL migrations through the
#      worker image (it carries the full codebase + tsx), starts the stack.
#   5. Smoke-tests: HTTP→HTTPS redirect and /api/health over the local
#      proxy (self-signed check skipped with -k until Let's Encrypt
#      issuance completes against the public DNS name).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"
COMPOSE=(docker compose --env-file "${ROOT_DIR}/.env" -f docker/compose.yml)
DOMAIN="${DONG_DOMAIN:-dong.cestmoi.ir}"

echo "== Dong deploy (root: ${ROOT_DIR}, domain: ${DOMAIN}) =="

# ------------------------------------------------------------ prereqs
for cmd in docker curl openssl; do
  command -v "${cmd}" >/dev/null 2>&1 || { echo "MISSING prerequisite: ${cmd}" >&2; exit 1; }
done
docker compose version >/dev/null 2>&1 || { echo "MISSING: docker compose v2 plugin" >&2; exit 1; }

# ------------------------------------------------------------ .env
if [[ ! -f .env ]]; then
  echo "-- first run: creating .env from .env.example with server-generated secrets"
  cp .env.example .env
  pg_pass="$(openssl rand -hex 24)"
  app_pg_pass="$(openssl rand -hex 24)"
  auth_secret="$(openssl rand -hex 32)"
  # POSTGRES_PASSWORD feeds docker/compose.yml; DATABASE_URL /
  # APP_DATABASE_URL in .env are for host-side tooling (backups, load
  # tests) — inside compose, service URLs are derived from POSTGRES_*.
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${pg_pass}|" .env
  sed -i "s|^APP_DB_PASSWORD=.*|APP_DB_PASSWORD=${app_pg_pass}|" .env
  sed -i "s|^AUTH_SECRET=.*|AUTH_SECRET=${auth_secret}|" .env
  sed -i "s|^APP_BASE_URL=.*|APP_BASE_URL=https://${DOMAIN}|" .env
  chmod 600 .env
  echo "   .env created (mode 600). Fill MAILJET_API_KEY / MAILJET_API_SECRET /"
  echo "   MAIL_FROM in .env if real email is wanted; otherwise the app logs"
  echo "   outgoing mail through the Fake adapter (outbox rows still written)."
else
  echo "-- .env exists, leaving it untouched"
fi

# APP_DB_PASSWORD was added after the first production .env was created:
# generate it into an existing .env when missing or still the placeholder,
# so docker/compose.yml can build the app's APP_DATABASE_URL (ADR-007).
if ! grep -qE '^APP_DB_PASSWORD=[^C]' .env || grep -q '^APP_DB_PASSWORD=CHANGE_ME' .env; then
  echo "-- generating APP_DB_PASSWORD into existing .env"
  app_pg_pass="$(openssl rand -hex 24)"
  if grep -q '^APP_DB_PASSWORD=' .env; then
    sed -i "s|^APP_DB_PASSWORD=.*|APP_DB_PASSWORD=${app_pg_pass}|" .env
  else
    echo "APP_DB_PASSWORD=${app_pg_pass}" >> .env
  fi
  chmod 600 .env
fi

# ------------------------------------------------------------ pre-deploy backup
if "${COMPOSE[@]}" ps postgres 2>/dev/null | grep -q "Up"; then
  echo "-- pre-deploy backup"
  mkdir -p backups
  stamp="$(date +%Y%m%d-%H%M%S)"
  "${COMPOSE[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    | gzip > "backups/pre-deploy-${stamp}.sql.gz"
  echo "   backups/pre-deploy-${stamp}.sql.gz"
  find backups -name 'pre-deploy-*.sql.gz' -type f -mtime +30 -delete || true
else
  echo "-- no running Postgres yet (first deploy): skipping pre-deploy backup"
fi

# ------------------------------------------------------------ build + migrate + up
echo "-- building images"
"${COMPOSE[@]}" build

echo "-- starting Postgres"
"${COMPOSE[@]}" up -d postgres
for i in $(seq 1 30); do
  if "${COMPOSE[@]}" exec -T postgres sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null 2>&1; then
    break
  fi
  sleep 2
  [[ "${i}" == "30" ]] && { echo "Postgres did not become ready" >&2; exit 1; }
done

echo "-- ensuring the dong_app runtime role exists (ADR-007)"
# The migrations grant privileges to dong_app only when the role already
# exists, and the app connects as dong_app (APP_DATABASE_URL in compose).
# Create/refresh it BEFORE migrating. The password comes from .env and is
# never echoed (psql prints only the command tag).
app_db_password="$(grep '^APP_DB_PASSWORD=' .env | cut -d= -f2-)"
# Retry loop: on first init the postgres image starts a temporary server
# for its init scripts and restarts it, so the socket can vanish briefly
# after pg_isready first succeeds. The statements are idempotent.
role_sql="DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    CREATE ROLE dong_app LOGIN NOBYPASSRLS;
  END IF;
END \$\$;
ALTER ROLE dong_app WITH LOGIN NOBYPASSRLS PASSWORD '${app_db_password}';"
for i in $(seq 1 15); do
  if "${COMPOSE[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<<"${role_sql}"; then
    break
  fi
  sleep 2
  [[ "${i}" == "15" ]] && { echo "could not ensure the dong_app role" >&2; exit 1; }
done

echo "-- running migrations (worker image, privileged DATABASE_URL)"
"${COMPOSE[@]}" run --rm worker npx tsx scripts/migrate-all.ts

echo "-- starting the full stack"
"${COMPOSE[@]}" up -d

# ------------------------------------------------------------ smoke tests
echo "-- smoke tests"
sleep 3
redirect_code="$(curl -s -o /dev/null -w '%{http_code}' --resolve "${DOMAIN}:80:127.0.0.1" "http://${DOMAIN}/" || true)"
echo "   HTTP  -> ${redirect_code} (expect 301/308 redirect to HTTPS)"
# The app needs a few seconds to boot (longer on small VPS instances, and
# Caddy may still be issuing the first certificate): retry for ~60s.
health=""
for i in $(seq 1 30); do
  health="$(curl -sk --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/api/health" || true)"
  [[ "${health}" == *'"status":"ok"'* ]] && break
  sleep 2
done
echo "   HTTPS /api/health -> ${health}"
if [[ "${health}" == *'"status":"ok"'* ]]; then
  echo "== deploy OK: https://${DOMAIN} =="
else
  echo "== deploy finished but health check did not return ok — inspect: ${COMPOSE[*]} logs ==" >&2
  "${COMPOSE[@]}" ps
  exit 1
fi
"${COMPOSE[@]}" ps
