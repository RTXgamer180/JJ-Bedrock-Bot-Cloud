# JJ Bedrock Bot Cloud — backend deployment patch

This patch keeps the public site on GitHub Pages and runs the actual bot backend on an Oracle Cloud Always Free Ubuntu VM. GitHub Actions then SSHes into that VM and redeploys the backend on pushes to `main`.

**Important:** this is not a GitHub-only server. GitHub Pages cannot host a running Node/WebSocket process, and a GitHub-hosted Actions runner is temporary (maximum six hours per job). The VM is what keeps the backend alive between workflow runs.

## Files in this patch

Unzip this archive into the root of your existing `JJ-Bedrock-Bot-Cloud` repository, allowing it to merge/replace the matching files:

- `.github/workflows/deploy-backend.yml` — deploys the backend over SSH.
- `.github/workflows/backend-check.yml` — syntax, install and startup check; cleans up the test process.
- `.github/workflows/launch.yml` — publishes only website files to Pages, not backend source/scripts.
- `scripts/bootstrap-bedboo.sh` and `scripts/start-bedboo.sh` — use Corepack directly so a server install does not need to create global `pnpm` links.
- `scripts/provision-oci-vm.sh` — one-time Ubuntu VM setup, Node 24, Caddy HTTPS reverse proxy and systemd service.
- `scripts/deploy-backend.sh` — pulls `main`, rebuilds the Bedboo workspace, restarts the backend and checks `/health`.
- `app-js-fix.txt` — exact repair for the broken `updateClock()` function in the current `app.js`.

## 1. Create the VM

Use an Ubuntu 24.04 VM. Oracle's Always Free Ampere A1 allowance is up to 2 OCPUs and 12 GB RAM per month in the account's home region. Capacity is not guaranteed, and Oracle may reclaim an Always Free VM if it meets the documented idle criteria for seven days. It is therefore a low-cost route, not a 100%-uptime promise.

For the account/payment step, have a parent or guardian help manage the cloud account. Oracle's Free Tier signup requires a qualifying card for verification; the provider says the card is not charged unless you upgrade. Do not upgrade the tenancy or create billable resources for this project.

In the VM network rules, allow inbound **TCP 22, 80 and 443**. Do not open TCP 8080 to the public internet. The backend listens on 8080 locally and Caddy publishes it over HTTPS/WSS.

## 2. First-time VM setup

Connect to the Ubuntu VM by SSH. Clone your existing public repository and run the provisioning script:

```bash
sudo apt update
sudo apt install -y git
sudo git clone https://github.com/RTXgamer180/JJ-Bedrock-Bot-Cloud.git /opt/jj-bedrock-bot-cloud
sudo chown -R "$USER:$USER" /opt/jj-bedrock-bot-cloud
cd /opt/jj-bedrock-bot-cloud
```

Find the VM's public IPv4 address in the Oracle console. A quick IP-based hostname can be written as `PUBLIC.IP.ADDRESS.nip.io`, for example `203.0.113.10.nip.io` (replace the example IP with the real one). For a more reliable long-term address, use a domain you control that points to the VM.

Run the provisioning script with the public hostname and the exact Bedrock server hostname(s) the backend may connect to:

```bash
sudo bash scripts/provision-oci-vm.sh 203.0.113.10.nip.io play.example.net
```

Replace both example values. Multiple allowed server hostnames can be comma-separated. The backend intentionally keeps its hostname allowlist; it must not become an unrestricted public network proxy.

Caddy obtains HTTPS automatically when the hostname resolves to the VM and inbound TCP 80/443 are open. Check:

```text
https://YOUR-DOMAIN/health
```

It should return JSON containing `"ok":true`.

## 3. Point the website at the backend

Edit `config.js` in the repository and set:

```js
window.JJ_CONFIG = {
  BACKEND_URL: "https://YOUR-DOMAIN"
};
```

Use the exact hostname from the provisioning step, with no trailing slash. Push the change to `main`. GitHub Pages will deploy the website.

Also repair the syntax error in `app.js` using `app-js-fix.txt` before testing the page. That existing syntax error prevents the frontend JavaScript from running.

## 4. Add GitHub Actions secrets

Open the repository's **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret | Value |
|---|---|
| `VPS_HOST` | VM public IPv4 address (SSH host) |
| `VPS_USER` | `ubuntu` (or the VM's actual SSH username) |
| `VPS_SSH_PRIVATE_KEY` | Private SSH key used to log into the VM; never commit it to the repository |
| `VPS_KNOWN_HOSTS` | Verified SSH host-key line for the VM, e.g. output of `ssh-keyscan -H VM_PUBLIC_IP` after checking the host fingerprint |
| `VPS_SSH_PORT` | Optional; normally `22` |

Do not paste the private key into chat or put it in `config.js`.

After adding the secrets, open **Actions → Deploy JJ Bedrock Bot Backend → Run workflow** once. Future pushes to `backend/**` or `scripts/**` will trigger deployment automatically.

## 5. Session limits and allowlist

The existing backend configuration stays in place: two concurrent browser sessions by default, a ten-minute bot session cap, heartbeat expiry, Microsoft device-code sign-in, and allowed Bedrock hostnames/ports. The host allowlist is configured on the VM in `/etc/jj-bedrock-bot-cloud.env`; to change it, edit that file and run:

```bash
sudo systemctl restart jj-bedrock-bot-cloud
```

Do not remove the hostname allowlist. If you want users to connect to different servers, add only the specific hostnames you authorize.

## Limits to understand

- GitHub Actions is a deployer/checker here; it does not host the live backend.
- Oracle Always Free has capacity limits and an idle-resource reclamation policy; do not assume guaranteed uptime.
- Bedrock NetherNet connectivity depends on the Bedrock server and network path. The VM supports normal Linux networking, but the full Bedrock login path still needs an end-to-end test against your own server.
- If the service fails, inspect it on the VM with `sudo journalctl -u jj-bedrock-bot-cloud -n 100 --no-pager`.
