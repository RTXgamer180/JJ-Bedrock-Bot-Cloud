#!/usr/bin/env bash
set -euo pipefail

# Run this ONCE on a fresh Ubuntu 24.04 VM, from the cloned repository root:
# sudo bash scripts/provision-oci-vm.sh <backend-domain> <allowed-bedrock-hosts>
# Example domain: 203.0.113.10.nip.io (replace with your real VM public IP)
# Example host list: play.example.net,another.example.net

DOMAIN="${1:-}"
ALLOWED_HOSTS="${2:-}"
if [[ -z "$DOMAIN" || -z "$ALLOWED_HOSTS" ]]; then
  echo "Usage: sudo bash scripts/provision-oci-vm.sh <backend-domain> <allowed-bedrock-hosts>" >&2
  exit 2
fi
if [[ ! "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ || ! "$ALLOWED_HOSTS" =~ ^[A-Za-z0-9.,-]+$ ]]; then
  echo 'Use hostnames only: no URL scheme, spaces, paths, or ports.' >&2
  exit 2
fi

if [[ "${EUID}" -ne 0 ]]; then
  echo 'Run this script with sudo.' >&2
  exit 1
fi

APP_USER="${SUDO_USER:-ubuntu}"
APP_DIR="/opt/jj-bedrock-bot-cloud"

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y \
  ca-certificates curl git build-essential cmake python3 gnupg debian-keyring debian-archive-keyring apt-transport-https

# Install Node.js 24 (includes Corepack).
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh
bash /tmp/nodesource_setup.sh
DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs

# Install Caddy for automatic HTTPS and WebSocket reverse proxying.
install -d -m 0755 /usr/share/keyrings
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  > /etc/apt/sources.list.d/caddy-stable.list
chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y caddy

command -v corepack >/dev/null 2>&1 || { echo 'Corepack was not installed with Node.js.' >&2; exit 1; }
id "$APP_USER" >/dev/null 2>&1 || { echo "VM user '$APP_USER' does not exist." >&2; exit 1; }

install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
if [[ ! -d "$APP_DIR/.git" ]]; then
  sudo -u "$APP_USER" git clone --branch main --depth 1 \
    https://github.com/RTXgamer180/JJ-Bedrock-Bot-Cloud.git "$APP_DIR"
fi

# Build the upstream Bedboo workspace as the unprivileged service/deploy user.
sudo -u "$APP_USER" bash "$APP_DIR/scripts/bootstrap-bedboo.sh"

cat > /etc/jj-bedrock-bot-cloud.env <<ENV
PORT=8080
MAX_SESSIONS=2
SESSION_LIMIT_MS=600000
HEARTBEAT_TIMEOUT_MS=22000
ALLOWED_SERVER_PORTS=19132
ALLOWED_SERVER_HOSTS=$ALLOWED_HOSTS
FRONTEND_ORIGINS=https://rtxgamer180.github.io
ENV
chmod 600 /etc/jj-bedrock-bot-cloud.env
chown root:root /etc/jj-bedrock-bot-cloud.env

COREPACK_BIN="$(command -v corepack)"
cat > /etc/systemd/system/jj-bedrock-bot-cloud.service <<UNIT
[Unit]
Description=JJ Bedrock Bot Cloud backend
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR/.bedboo
EnvironmentFile=/etc/jj-bedrock-bot-cloud.env
Environment=NODE_ENV=production
ExecStart=$COREPACK_BIN pnpm --filter jj-bedrock-bot-cloud start
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
  encode zstd gzip
  reverse_proxy 127.0.0.1:8080
}
CADDY

# Permit the Ubuntu SSH user to restart/check only this service from deploy-backend.sh.
SYSTEMCTL_BIN="$(command -v systemctl)"
printf '%s ALL=(root) NOPASSWD: %s stop jj-bedrock-bot-cloud.service, %s start jj-bedrock-bot-cloud.service, %s is-active jj-bedrock-bot-cloud.service, %s status jj-bedrock-bot-cloud.service, %s journalctl -u jj-bedrock-bot-cloud.service -n 80 --no-pager\n' \
  "$APP_USER" "$SYSTEMCTL_BIN" "$SYSTEMCTL_BIN" "$SYSTEMCTL_BIN" "$SYSTEMCTL_BIN" "$(command -v journalctl)" \
  > /etc/sudoers.d/jj-bedrock-bot-cloud
chmod 440 /etc/sudoers.d/jj-bedrock-bot-cloud
visudo -cf /etc/sudoers.d/jj-bedrock-bot-cloud

systemctl daemon-reload
systemctl enable --now jj-bedrock-bot-cloud.service
systemctl enable --now caddy

cat <<DONE

Provisioning finished.
Backend domain: https://$DOMAIN
Health check:   https://$DOMAIN/health

NEXT:
1. In your Oracle VCN security rules, allow inbound TCP 22, 80 and 443.
   Do NOT expose port 8080 publicly.
2. Make sure the domain above resolves to this VM's public IPv4 address.
3. Set config.js BACKEND_URL to https://$DOMAIN and push to GitHub.
4. Add the GitHub Actions secrets listed in README-DEPLOYMENT.md.
DONE
