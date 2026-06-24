#!/usr/bin/env bash
#
# sync-db.sh — Sync local MySQL database with production (schema + data).
#
# Usage:
#   cd api && bash scripts/sync-db.sh
#
# Requires: Docker (uses mysql/mysqldump inside the talabatk-mysql container)
#

set -euo pipefail

CONTAINER="talabatk-mysql"
DUMP_PATH="/tmp/talabatk-prod-dump.sql"
DUMP_SCRIPT="/tmp/talabatk-dump.sh"

# ── Check Docker container is running ──────────────────────────────────────
if ! docker ps --format '{{.Names}}' | grep -q "^${CONTAINER}$"; then
    echo "❌ Docker container '$CONTAINER' is not running."
    echo "   Run: docker compose up -d"
    exit 1
fi

# ── Load local DB config from .env ─────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$API_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
    echo "❌ .env file not found at $ENV_FILE"
    exit 1
fi

get_env() {
    grep "^$1=" "$ENV_FILE" | head -1 | cut -d '=' -f2- | tr -d '"' | tr -d "'"
}

LOCAL_USER="$(get_env DB_USER)"
LOCAL_PASS="$(get_env DB_PASS)"
LOCAL_DB="$(get_env DB_NAME)"

# ── Production DB config (no secrets hardcoded) ───────────────────────────
PROD_HOST="talabatk-db-do-user-17719206-0.e.db.ondigitalocean.com"
PROD_PORT="25060"
PROD_USER="doadmin"
PROD_DB="defaultdb"

# ── Prompt for production password ────────────────────────────────────────
echo "🔄 Talabatk DB Sync: Production → Local"
echo "────────────────────────────────────────"
echo "  Prod:  $PROD_USER@$PROD_HOST:$PROD_PORT/$PROD_DB"
echo "  Local: $LOCAL_USER@$CONTAINER/$LOCAL_DB"
echo "────────────────────────────────────────"
echo ""
read -rsp "🔑 Enter production database password: " PROD_PASS
echo ""

if [ -z "$PROD_PASS" ]; then
    echo "❌ Password cannot be empty."
    exit 1
fi

# ── Verify local DB is reachable ──────────────────────────────────────────
echo ""
echo "⏳ Checking local database connection..."
if ! docker exec -i "$CONTAINER" mysql -u "$LOCAL_USER" -p"$LOCAL_PASS" -e "SELECT 1" "$LOCAL_DB" &>/dev/null; then
    echo "❌ Cannot connect to local database inside container."
    exit 1
fi
echo "✅ Local database is reachable."

# ── Verify prod DB is reachable ───────────────────────────────────────────
echo "⏳ Checking production database connection..."
if ! docker exec -i "$CONTAINER" mysql \
    -h "$PROD_HOST" -P "$PROD_PORT" -u "$PROD_USER" -p"$PROD_PASS" \
    --ssl-mode=REQUIRED -e "SELECT 1" "$PROD_DB" &>/dev/null; then
    echo "❌ Cannot connect to production database. Check password and network."
    exit 1
fi
echo "✅ Production database is reachable."

# ── Write dump script into container (avoids shell quoting issues) ────────
# Using a heredoc piped into a file inside the container
docker exec "$CONTAINER" rm -f "$DUMP_SCRIPT" "$DUMP_PATH" /tmp/mysqldump-err.log

docker exec -i "$CONTAINER" tee "$DUMP_SCRIPT" > /dev/null << 'INNERSCRIPT'
#!/bin/bash
set -e

mysqldump \
    -h "$PROD_HOST" \
    -P "$PROD_PORT" \
    -u "$PROD_USER" \
    -p"$PROD_PASS" \
    --ssl-mode=REQUIRED \
    --single-transaction \
    --quick \
    --routines \
    --triggers \
    --set-gtid-purged=OFF \
    --column-statistics=0 \
    --max-allowed-packet=512M \
    "$PROD_DB" \
    > "$DUMP_PATH" 2>/tmp/mysqldump-err.log

# Verify dump completed
if ! tail -1 "$DUMP_PATH" | grep -q 'Dump completed'; then
    echo "DUMP_FAILED"
    cat /tmp/mysqldump-err.log
    exit 1
fi

du -h "$DUMP_PATH" | cut -f1
INNERSCRIPT

docker exec "$CONTAINER" chmod +x "$DUMP_SCRIPT"

# ── Run the dump ──────────────────────────────────────────────────────────
echo ""
echo "⏳ Dumping production database (schema + data)..."
echo "   This may take a few minutes for large databases..."

DUMP_OUTPUT=$(docker exec \
    -e PROD_HOST="$PROD_HOST" \
    -e PROD_PORT="$PROD_PORT" \
    -e PROD_USER="$PROD_USER" \
    -e PROD_PASS="$PROD_PASS" \
    -e PROD_DB="$PROD_DB" \
    -e DUMP_PATH="$DUMP_PATH" \
    "$CONTAINER" bash "$DUMP_SCRIPT" 2>&1) || true

if echo "$DUMP_OUTPUT" | grep -q "DUMP_FAILED"; then
    echo "❌ Dump failed. Errors:"
    echo "$DUMP_OUTPUT" | grep -v "DUMP_FAILED"
    docker exec "$CONTAINER" rm -f "$DUMP_SCRIPT" "$DUMP_PATH" /tmp/mysqldump-err.log
    exit 1
fi

echo "✅ Dump complete ($DUMP_OUTPUT). Verified: 'Dump completed' marker found."

# ── Import into local database ────────────────────────────────────────────
echo ""
echo "⏳ Importing into local database..."
echo "   ⚠️  This will DROP and recreate all tables in '$LOCAL_DB'."
read -rp "   Continue? (y/N): " CONFIRM
if [[ ! "$CONFIRM" =~ ^[Yy]$ ]]; then
    docker exec "$CONTAINER" rm -f "$DUMP_SCRIPT" "$DUMP_PATH" /tmp/mysqldump-err.log
    echo "❌ Aborted."
    exit 0
fi

# Drop and recreate local DB
docker exec -i "$CONTAINER" mysql -u "$LOCAL_USER" -p"$LOCAL_PASS" -e "
    DROP DATABASE IF EXISTS \`$LOCAL_DB\`;
    CREATE DATABASE \`$LOCAL_DB\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
"

# Import (entirely inside container)
echo "⏳ Importing dump file..."
docker exec \
    -e LOCAL_USER="$LOCAL_USER" \
    -e LOCAL_PASS="$LOCAL_PASS" \
    -e LOCAL_DB="$LOCAL_DB" \
    -e DUMP_PATH="$DUMP_PATH" \
    "$CONTAINER" bash -c 'mysql -u "$LOCAL_USER" -p"$LOCAL_PASS" "$LOCAL_DB" < "$DUMP_PATH"'

# Cleanup
docker exec "$CONTAINER" rm -f "$DUMP_SCRIPT" "$DUMP_PATH" /tmp/mysqldump-err.log
echo "✅ Import complete."

# ── Summary ───────────────────────────────────────────────────────────────
TABLE_COUNT=$(docker exec -i "$CONTAINER" mysql -u "$LOCAL_USER" -p"$LOCAL_PASS" -N -e \
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$LOCAL_DB';" 2>/dev/null)

DB_SIZE=$(docker exec -i "$CONTAINER" mysql -u "$LOCAL_USER" -p"$LOCAL_PASS" -N -e \
    "SELECT ROUND(SUM(data_length + index_length)/1024/1024, 2) FROM information_schema.tables WHERE table_schema = '$LOCAL_DB';" 2>/dev/null)

echo ""
echo "🎉 Sync complete!"
echo "   $TABLE_COUNT tables, ${DB_SIZE} MB synced from production → local."
echo "   Local DB: $LOCAL_USER@$CONTAINER/$LOCAL_DB"
