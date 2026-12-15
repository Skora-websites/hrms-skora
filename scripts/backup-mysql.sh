#!/usr/bin/env bash
# MySQL backup for SKORA HRMS (aaPanel box: run via cron, e.g. daily 02:30).
#   0 2 * * * /www/wwwroot/hrms.skorainfotech.com/scripts/backup-mysql.sh
#
# Reads credentials from the app's .env.local (never hardcode them here).
# Keeps the last BACKUP_KEEP_DAYS days (default 14) of gzip dumps.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/../.env.local"
BACKUP_DIR="${BACKUP_DIR:-/www/backup/hrms-mysql}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

# Parse DB creds out of .env.local (last assignment wins, like dotenv).
get_env() {
  grep -E "^\s*$1\s*=" "$ENV_FILE" | tail -1 | sed -E "s/^\s*$1\s*=\s*//; s/^\"|\"\$|'|'\$//g"
}

DB_HOST="$(get_env MYSQL_HOST || echo localhost)"
DB_PORT="$(get_env MYSQL_PORT || echo 3306)"
DB_USER="$(get_env MYSQL_USER)"
DB_PASS="$(get_env MYSQL_PASSWORD)"
DB_NAME="$(get_env MYSQL_DATABASE || echo hrms)"

[ -n "$DB_USER" ] || { echo "MYSQL_USER missing in $ENV_FILE" >&2; exit 1; }

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/$DB_NAME-$STAMP.sql.gz"

echo "[$(date '+%F %T')] dumping $DB_NAME -> $OUT"
mysqldump \
  --host="$DB_HOST" --port="$DB_PORT" \
  --user="$DB_USER" --password="$DB_PASS" \
  --single-transaction --quick --routines --triggers \
  --set-gtid-purged=OFF \
  "$DB_NAME" | gzip > "$OUT"

SIZE=$(du -h "$OUT" | cut -f1)
echo "[$(date '+%F %T')] done ($SIZE)"

# Sanity check: a dump under 100 KB is almost certainly an error.
MIN_BYTES=$((100 * 1024))
ACTUAL=$(stat -c%s "$OUT" 2>/dev/null || stat -f%z "$OUT")
if [ "$ACTUAL" -lt "$MIN_BYTES" ]; then
  echo "WARNING: dump suspiciously small ($ACTUAL bytes) — investigate before trusting it." >&2
fi

# Prune old dumps.
find "$BACKUP_DIR" -name "$DB_NAME-*.sql.gz" -mtime "+$KEEP_DAYS" -delete
echo "[$(date '+%F %T')] pruned dumps older than $KEEP_DAYS days"
