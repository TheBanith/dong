#!/usr/bin/env bash
# Dong — database backup (task T0.8; plan §6: daily pg_dump, 30-day retention,
# plus an off-server copy in production — the off-server copy is ops, not this script).
#
# Usage: scripts/backup.sh [database_url]
# Writes backups/dong_dev-YYYYmmdd-HHMMSS.sql.gz and prunes files older than 30 days.
set -euo pipefail

DB_URL="${1:-${DATABASE_URL:-postgres://dong:dong_dev_local@127.0.0.1:5432/dong_dev}}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${ROOT_DIR}/backups"
mkdir -p "${BACKUP_DIR}"

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${BACKUP_DIR}/dong_dev-${STAMP}.sql.gz"

pg_dump "${DB_URL}" | gzip > "${OUT}"
echo "Backup written: ${OUT}"

# Retention: 30 days (plan §6).
find "${BACKUP_DIR}" -name 'dong_dev-*.sql.gz' -type f -mtime +30 -delete || true
