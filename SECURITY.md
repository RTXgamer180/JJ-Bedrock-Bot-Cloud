# Security notes

This project is deliberately configured as a small, temporary, owner-approved bot controller.

- The backend refuses every server unless its hostname is explicitly listed in `ALLOWED_SERVER_HOSTS`.
- Ports are restricted by `ALLOWED_SERVER_PORTS` (default: `19132`).
- The service accepts only explicitly listed browser origins.
- Each WebSocket may start one bot; the process has a global session cap and a 10-minute session limit.
- A heartbeat timeout ends abandoned sessions. Closing a tab normally closes its WebSocket immediately; heartbeat expiry is the fallback.
- Chat is rate-limited and slash commands are blocked. There are no combat/PvP controls.
- Microsoft authentication is required. Each browser connection gets a separate temporary token-cache directory that is deleted when the session ends.
- No database or session persistence is used. Hosting providers may still retain platform-level logs according to their own policies.

Do not set `ALLOWED_SERVER_HOSTS` to `*` or accept arbitrary user-supplied hosts. Only list a server that you own or have explicit permission to use for this bot. This project requires normal Microsoft/Xbox authentication; cracked/offline authentication is not supported.
