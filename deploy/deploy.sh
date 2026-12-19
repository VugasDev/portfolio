#!/usr/bin/env bash
# /opt/portfolio/deploy/deploy.sh
# Rebuilds the portfolio container when the webhook-container writes .deploy-trigger.
set -euo pipefail

APP_DIR="/opt/portfolio"
TRIGGER="$APP_DIR/.deploy-trigger"
LOGFILE="$APP_DIR/deploy.log"

log() { echo "[$(date -Is)] $*" | tee -a "$LOGFILE"; }

cd "$APP_DIR"

if [[ ! -f "$TRIGGER" ]]; then
  log "no trigger, exit"
  exit 0
fi

# Build-Cache begrenzen. Jedes neue node:22-Image legt rund 3 GB dazu, ohne Grenze läuft die Platte voll.
# Steht vor der ersten Logzeile, weil auf einer vollen Platte schon das Schreiben ins Log scheitert.
docker builder prune --force --max-used-space 5gb || echo "Build-Cache konnte nicht begrenzt werden" >&2

log "deploy begin — $(cat "$TRIGGER" | head -1)"

# Git-Update läuft hier auf dem Host (hat SSH-Key; Repo ist privat), nicht im Container.
git fetch origin main >>"$LOGFILE" 2>&1
git reset --hard origin/main >>"$LOGFILE" 2>&1

# Build + restart just the portfolio service.
if docker compose up -d --build portfolio >>"$LOGFILE" 2>&1; then
  rm -f "$TRIGGER"
  log "deploy OK"
else
  log "deploy FAILED (trigger kept for retry/inspection)"
  exit 1
fi
