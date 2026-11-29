# JJ Bedrock Bot Cloud

A responsive GitHub Pages controller with a temporary Bedrock bot backend.

## What's included

- GitHub Pages static website (`index.html`, `style.css`, `app.js`, `config.js`).
- Node.js WebSocket backend using [bedboo](https://github.com/LiteLDev/bedboo) and `mineflayer-pathfinder`.
- Mobile joystick, jump, sprint, sneak, chat, follow-player control, coordinate/health readout, and a lightweight top-down nearby-player radar.
- One bot per browser WebSocket, maximum two concurrent sessions by default, 10-minute hard session limit, and 22-second heartbeat expiry.
- No database and no app-level session persistence.

The radar is a 2D position display, **not** a first-person 3D video feed. This starter has no PvP/attack feature.

## Important architecture limit

GitHub Pages only hosts static front-end files. It cannot run Python/Node bot processes. This project therefore uses:

1. **GitHub Pages** for the public website.
2. **A separate Node.js service** for the bot runtime and WebSocket API.

`render.yaml` is included as a free-tier deployment starting point for the backend. Free hosting has resource, sleep, and availability limits. Bedrock NetherNet uses server networking beyond ordinary webpage traffic; this exact free-host combination has not been end-to-end tested, so a deployed service may still fail to establish the Bedrock connection if its network platform blocks the needed traffic.

## 1. Create your GitHub repository

1. On GitHub, create a new public repository named `JJ-Bedrock-Bot-Cloud`.
2. Upload the contents of this ZIP into the **root** of the `main` branch (upload the files and folders inside the project, not the outer project folder).
3. Open **Settings → Pages** and choose **GitHub Actions** as the build/deploy source. The included `.github/workflows/pages.yml` deploys the site on every push to `main`.
4. Your site URL will be `https://YOUR-GITHUB-USERNAME.github.io/JJ-Bedrock-Bot-Cloud/`.

## 2. Deploy the backend (free-tier starting point)

1. Create an account with a hosting provider that supports persistent WebSockets and outbound Bedrock NetherNet networking. The included `render.yaml` is a Render Blueprint starting point.
2. Create a new Blueprint deployment from this repository and select the free web-service plan.
3. Set `ALLOWED_SERVER_HOSTS` to the exact server hostname you own or have permission to use, for example `play.your-server.example`. Do not enter `https://`, a path, or a port. Multiple hosts can be comma-separated.
4. Set `ALLOWED_SERVER_PORTS` to the permitted port(s), default `19132`.
5. Set `FRONTEND_ORIGINS` to the origin of your GitHub Pages site, without the project path. For example: `https://YOUR-GITHUB-USERNAME.github.io`.
6. Wait for `/health` to return JSON with `ok: true`.

The build script clones the upstream bedboo repository because bedboo is currently documented as a workspace package rather than a normal npm package. It then installs the controller as a package inside that workspace. Node.js 24+ is required.

## 3. Connect the website to the backend

Edit `config.js` and set:

```js
window.JJ_CONFIG = {
  BACKEND_URL: "https://YOUR-BACKEND-SERVICE.onrender.com"
};
```

Commit and push the change. Reload the GitHub Pages site. The service indicator should show **Backend online**.

## 4. Bedrock server requirements

- Choose a Bedrock version supported by the current bedboo documentation: `1.26.40`, `1.26.45`, `1.26.51`, or `1.26.60`.
- This project uses bedboo's `transport: 'nethernet'` and `auth: 'microsoft'`.
- Every visitor must sign in through Microsoft's official one-time device-code flow with an account that owns Minecraft Bedrock. The site does not collect passwords. Authentication tokens are kept only in a per-session temporary directory and deleted when the bot session ends. The bot joins using that authenticated account's Minecraft gamertag. Cracked/offline authentication is not supported.
- The server's NetherNet connection/signalling and network paths must be reachable from the backend host. The server and cloud provider must support the required TCP/UDP/WebRTC traffic.

## Session behavior

- Each browser WebSocket gets its own temporary in-memory session.
- A session can start only one bot.
- Closing the page sends a stop message and closes the WebSocket. The backend stops the bot when it sees that closure.
- If the browser disappears without a clean close, a 22-second heartbeat timeout stops the bot.
- Each bot is stopped after 10 minutes even if the page remains open.
- The backend allows at most two simultaneous WebSocket sessions by default.
- Reloading the page creates a new session; no earlier session is restored.

Render free web services sleep after 15 minutes without inbound traffic (including WebSocket messages); this page sends a heartbeat every five seconds while open, so an active session keeps the service awake. Render currently includes 750 free instance hours per workspace per calendar month, but may restart a free service at any time. In that case active bot sessions end. No service is guaranteed to remain available for free forever.

## Local backend development

The easiest local path is to use the same bedboo workspace bootstrap as the cloud build. You need Node.js 24+, Git, and Corepack:

```bash
bash scripts/bootstrap-bedboo.sh
ALLOWED_SERVER_HOSTS=play.your-server.example FRONTEND_ORIGINS=http://localhost:8080 bash scripts/start-bedboo.sh
```

To test the static page locally, serve the repository root with any static file server and set `BACKEND_URL` to your backend URL in `config.js`.

## Configuration

| Environment variable | Default | Meaning |
|---|---:|---|
| `PORT` | `8080` | Backend HTTP/WebSocket port |
| `MAX_SESSIONS` | `2` | Maximum simultaneous browser sessions |
| `SESSION_LIMIT_MS` | `600000` | Hard maximum session duration (10 minutes) |
| `HEARTBEAT_TIMEOUT_MS` | `22000` | Stops stale browser sessions |
| `ALLOWED_SERVER_HOSTS` | empty | Required exact host allowlist; empty disables bot launches |
| `ALLOWED_SERVER_PORTS` | `19132` | Allowed Bedrock server ports |
| `FRONTEND_ORIGINS` | `https://rtxgamer180.github.io` plus local dev origins | Exact allowed browser origins |

## References

- bedboo docs and supported versions: <https://levimc.org/bedboo/reference/api>
- bedboo first-bot tutorial and workspace installation: <https://levimc.org/tutorials/automate/first-bedboo-bot/>
- bedboo source repository: <https://github.com/LiteLDev/bedboo>
- GitHub Pages documentation: <https://docs.github.com/pages>
