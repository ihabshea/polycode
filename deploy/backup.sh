#!/bin/sh
# Cold backup of a Compose-managed Polymath Code data volume.
# Usage: ./deploy/backup.sh [/path/to/backups]
set -eu
BACKUP_DIR="${1:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
VOLUME="$(docker volume ls --format '{{.Name}}' | grep -E '(_|-)t3data$' | head -1)"
if [ -z "$VOLUME" ]; then
  echo "No t3data volume found; set the Compose project name or back up T3CODE_HOME yourself." >&2
  exit 1
fi
docker compose stop t3
trap 'docker compose start t3' EXIT INT TERM
docker run --rm -v "$VOLUME:/data:ro" -v "$(cd "$BACKUP_DIR" && pwd):/backup" alpine \
  tar -czf "/backup/$STAMP-t3data.tgz" -C /data .
echo "Wrote $BACKUP_DIR/$STAMP-t3data.tgz from volume $VOLUME"
