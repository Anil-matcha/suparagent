#!/bin/sh
# Backup-first, health-verified updater for a Docker Compose Suparagent VPS installation.
set -eu

INSTALL_DIR="${INSTALL_DIR:-/opt/suparagent}"
ENV_FILE="${INSTALL_DIR}/suparagent.env"
BRANCH="${INSTALL_BRANCH:-main}"
HEALTH_WAIT_S="${INSTALL_HEALTH_WAIT_S:-180}"

[ "$(id -u)" -eq 0 ] || { echo "Run as root (with sudo)." >&2; exit 1; }
[ -d "$INSTALL_DIR/.git" ] && [ -f "$ENV_FILE" ] || { echo "Missing installation in $INSTALL_DIR." >&2; exit 1; }

cd "$INSTALL_DIR"
PREV_SHA=$(git rev-parse HEAD)
STAMP=$(date -u +%Y%m%d-%H%M%S)
BACKUP_DIR="${INSTALL_DIR}/backups"
mkdir -p "$BACKUP_DIR"

echo "Backing up Suparagent data to $BACKUP_DIR/backup-${STAMP}.tar.gz..."
docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml exec -T suparagent \
  python -m app.server backup --out /tmp/suparagent-backup && \
  BACKUP_FILE=$(docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml exec -T suparagent \
    sh -c 'ls -1t /tmp/suparagent-backup/*.tar.gz 2>/dev/null | head -n 1') && \
  [ -n "$BACKUP_FILE" ] && \
  docker cp "$(docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml ps -q suparagent):${BACKUP_FILE}" \
    "${BACKUP_DIR}/backup-${STAMP}.tar.gz" || true

echo "Pulling latest code ($BRANCH)..."
git fetch origin "$BRANCH" --depth 1
git checkout -B "$BRANCH" "origin/$BRANCH"

echo "Rebuilding and restarting..."
docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml build
docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml up -d

ELAPSED=0
HEALTHY=0
while [ "$ELAPSED" -lt "$HEALTH_WAIT_S" ]; do
  if docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml exec -T suparagent \
    python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)" >/dev/null 2>&1; then
    HEALTHY=1
    break
  fi
  sleep 3
  ELAPSED=$((ELAPSED + 3))
done

if [ "$HEALTHY" -eq 1 ]; then
  echo "Update succeeded cleanly at $(git rev-parse --short HEAD)."
  exit 0
fi

echo "Health check failed after update; rolling back to $PREV_SHA..." >&2
git checkout "$PREV_SHA"
docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml build
docker compose --env-file "$ENV_FILE" -f compose.yaml -f deploy/proxy/compose.caddy.yaml up -d
exit 1
