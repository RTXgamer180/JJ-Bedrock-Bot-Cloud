#!/usr/bin/env bash
set -euo pipefail
APP_DIR="/opt/jj-bedrock-bot-cloud"
cd "$APP_DIR"

# Pull exactly the latest main-branch version.
git fetch --depth=1 origin main
git reset --hard origin/main

# Stop the old process while replacing the temporary Bedboo workspace.
sudo systemctl stop jj-bedrock-bot-cloud.service || true
bash scripts/bootstrap-bedboo.sh
sudo systemctl start jj-bedrock-bot-cloud.service

# Fail the GitHub Actions job if systemd or the health endpoint is not ready.
for attempt in $(seq 1 30); do
  if curl --fail --silent http://127.0.0.1:8080/health >/tmp/jj-bedrock-health.json; then
    cat /tmp/jj-bedrock-health.json
    exit 0
  fi
  sleep 2
done

echo 'Backend did not become healthy. Recent service log:' >&2
sudo journalctl -u jj-bedrock-bot-cloud.service -n 80 --no-pager >&2 || true
exit 1
