'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const bedboo = require('bedboo');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');

const PORT = Number(process.env.PORT || 8080);
const MAX_SESSIONS = clampInt(process.env.MAX_SESSIONS, 1, 10, 2);
const SESSION_LIMIT_MS = clampInt(process.env.SESSION_LIMIT_MS, 60_000, 30 * 60_000, 10 * 60_000);
const HEARTBEAT_TIMEOUT_MS = clampInt(process.env.HEARTBEAT_TIMEOUT_MS, 10_000, 60_000, 22_000);
const ALLOWED_HOSTS = new Set((process.env.ALLOWED_SERVER_HOSTS || '').split(',').map(normalizeHost).filter(Boolean));
const ALLOWED_PORTS = new Set((process.env.ALLOWED_SERVER_PORTS || '19132').split(',').map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0 && v <= 65535));
const ALLOWED_ORIGINS = new Set((process.env.FRONTEND_ORIGINS || 'https://rtxgamer180.github.io,http://localhost:8080,http://127.0.0.1:8080').split(',').map((v) => v.trim()).filter(Boolean));
const SUPPORTED_VERSIONS = new Set(['1.26.40', '1.26.45', '1.26.51', '1.26.60']);
const ALLOWED_CONTROLS = new Set(['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']);
const sessions = new Map();

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}
function normalizeHost(host) {
  const value = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!value || value.length > 253 || value.includes('/') || value.includes('@') || value.includes(':')) return '';
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) return '';
  return value;
}
function safeSend(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function messageError(ws, message) { safeSend(ws, { type: 'error', message }); }
function originAllowed(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin);
}
function validateStart(data) {
  if (data.permission !== true) throw new Error('Confirm server-owner permission before connecting.');
  const host = normalizeHost(data.host);
  if (!host) throw new Error('Enter a valid server hostname (no scheme, path, or port).');
  if (!ALLOWED_HOSTS.has(host)) throw new Error('This host is not allowlisted by the service operator.');
  const port = Number(data.port);
  if (!Number.isInteger(port) || !ALLOWED_PORTS.has(port)) throw new Error('This port is not allowed by the service operator.');
  const authUserKey = `browser-session-${randomUUID()}`;
  const version = String(data.version || '1.26.60');
  if (!SUPPORTED_VERSIONS.has(version)) throw new Error('Unsupported Bedrock version selection.');
  return { host, port, authUserKey, version };
}
function sendStatus(ctx, state, text) {
  safeSend(ctx.ws, { type: 'status', state, text, sessionLimitSeconds: Math.floor(SESSION_LIMIT_MS / 1000) });
}
function clearBotControls(ctx) {
  const bot = ctx.bot;
  if (!bot) return;
  try { bot.clearControlStates(); } catch {}
  try { bot.pathfinder?.setGoal(null); } catch {}
}
function endSession(ctx, reason, closeSocket = false) {
  if (!ctx || ctx.ended) return;
  ctx.ended = true;
  clearTimeout(ctx.sessionTimer);
  clearInterval(ctx.snapshotTimer);
  clearBotControls(ctx);
  const bot = ctx.bot;
  ctx.bot = null;
  if (bot) {
    try { bot.quit(String(reason || 'Controller session ended').slice(0, 100)); }
    catch { try { bot._client?.close?.(); } catch {} }
  }
  if (ctx.authDir) {
    try { fs.rmSync(ctx.authDir, { recursive: true, force: true }); } catch {}
    ctx.authDir = null;
  }
  sendStatus(ctx, 'ended', String(reason || 'Session ended'));
  sessions.delete(ctx.ws);
  if (closeSocket && ctx.ws.readyState === WebSocket.OPEN) ctx.ws.close(1000, 'Session ended');
}
function getPlayers(bot) {
  const list = [];
  for (const [username, player] of Object.entries(bot.players || {})) {
    if (!username || username === bot.username || !player?.entity?.position) continue;
    const p = player.entity.position;
    list.push({ username, position: { x: Number(p.x), y: Number(p.y), z: Number(p.z) } });
  }
  return list.slice(0, 40);
}
function sendSnapshot(ctx) {
  if (!ctx.bot || ctx.ended || !ctx.spawned) return;
  const entity = ctx.bot.entity;
  const p = entity?.position;
  if (!p) return;
  const players = getPlayers(ctx.bot);
  safeSend(ctx.ws, {
    type: 'snapshot',
    position: { x: Number(p.x), y: Number(p.y), z: Number(p.z) },
    health: Number.isFinite(Number(entity.health)) ? Number(entity.health) : null,
    players
  });
}
function startBot(ctx, raw) {
  if (ctx.started) throw new Error('This browser session already launched a bot.');
  const data = validateStart(raw);
  ctx.started = true;
  ctx.lastHeartbeat = Date.now();
  sendStatus(ctx, 'connecting', `Connecting to ${data.host}:${data.port}…`);
  ctx.authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jj-bedrock-auth-'));
  const bot = bedboo.createBot({
    host: data.host,
    port: data.port,
    username: data.authUserKey,
    profilesFolder: ctx.authDir,
    auth: 'microsoft',
    onMsaCode: (code) => {
      if (ctx.ended) return;
      const verificationUri = typeof code?.verification_uri === 'string' ? code.verification_uri : 'https://microsoft.com/link';
      safeSend(ctx.ws, {
        type: 'auth',
        verificationUri,
        userCode: String(code?.user_code || '').slice(0, 24),
        message: String(code?.message || 'Open the Microsoft page and enter the one-time code.').slice(0, 240),
        expiresIn: Number(code?.expires_in) || null
      });
    },
    version: data.version,
    transport: 'nethernet',
    physicsEnabled: true,
    hideErrors: true
  });
  ctx.bot = bot;
  bot.loadPlugin(pathfinder);
  bot.once('spawn', () => {
    if (ctx.ended) return;
    ctx.spawned = true;
    try { bot.pathfinder.setMovements(new Movements(bot)); } catch {}
    const gamertag = String(bot.username || 'Microsoft account').slice(0, 40);
    safeSend(ctx.ws, { type: 'status', state: 'spawned', text: `Joined ${data.host} as ${gamertag}`, username: gamertag, sessionLimitSeconds: Math.floor(SESSION_LIMIT_MS / 1000) });
    safeSend(ctx.ws, { type: 'chat', username: 'SYSTEM', message: `${gamertag} joined the server.`, time: new Date().toLocaleTimeString() });
    sendSnapshot(ctx);
  });
  bot.on('chat', (username, message) => {
    if (ctx.ended || username === bot.username) return;
    safeSend(ctx.ws, { type: 'chat', username: String(username).slice(0, 40), message: String(message).slice(0, 250), time: new Date().toLocaleTimeString() });
  });
  bot.on('kicked', (reason) => {
    if (!ctx.ended) messageError(ctx.ws, `Server kicked the bot: ${String(reason).slice(0, 180)}`);
  });
  bot.on('error', (error) => {
    if (!ctx.ended) messageError(ctx.ws, `Bot error: ${String(error?.message || error).slice(0, 180)}`);
  });
  bot.on('end', (reason) => {
    if (!ctx.ended) endSession(ctx, `Bot disconnected${reason ? ': ' + String(reason).slice(0, 100) : ''}`, true);
  });
  ctx.sessionTimer = setTimeout(() => endSession(ctx, 'Session time limit reached', true), SESSION_LIMIT_MS);
  ctx.snapshotTimer = setInterval(() => sendSnapshot(ctx), 1000);
  ctx.snapshotTimer.unref?.();
}
function handleMessage(ctx, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  if (data.type === 'heartbeat') { ctx.lastHeartbeat = Date.now(); return; }
  if (data.type === 'start') {
    try { startBot(ctx, data); }
    catch (error) { messageError(ctx.ws, error.message || 'Could not start bot.'); endSession(ctx, 'Could not start bot', true); }
    return;
  }
  if (data.type === 'stop') { endSession(ctx, 'User stopped the session', true); return; }
  if (data.type === 'chat') {
    const message = String(data.message || '').trim();
    if (!ctx.bot || !ctx.spawned) return messageError(ctx.ws, 'The bot has not spawned yet.');
    if (!message || message.length > 200) return messageError(ctx.ws, 'Chat message must be 1–200 characters.');
    if (message.startsWith('/')) return messageError(ctx.ws, 'Slash commands are disabled in this public controller.');
    const now = Date.now();
    ctx.chatTimes = (ctx.chatTimes || []).filter((t) => now - t < 10_000);
    if (ctx.chatTimes.length >= 5) return messageError(ctx.ws, 'Chat rate limit: wait a few seconds.');
    ctx.chatTimes.push(now);
    try { ctx.bot.chat(message); } catch (error) { messageError(ctx.ws, 'Could not send chat: ' + error.message); }
    return;
  }
  if (data.type === 'control') {
    if (!ctx.bot || !ctx.spawned) return;
    const name = String(data.control || '');
    if (!ALLOWED_CONTROLS.has(name)) return messageError(ctx.ws, 'Unknown movement control.');
    try { ctx.bot.setControlState(name, data.enabled === true); }
    catch (error) { messageError(ctx.ws, 'Could not apply movement control: ' + error.message); }
    return;
  }
  if (data.type === 'follow') {
    if (!ctx.bot || !ctx.spawned) return;
    const username = String(data.username || '').trim();
    if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) return messageError(ctx.ws, 'Invalid player name.');
    const target = ctx.bot.players?.[username]?.entity;
    if (!target) return messageError(ctx.ws, 'That player is not currently visible to the bot.');
    try {
      if (!ctx.bot.pathfinder) throw new Error('Pathfinder plugin is unavailable.');
      ctx.bot.pathfinder.setMovements(new Movements(ctx.bot));
      ctx.bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
      safeSend(ctx.ws, { type: 'chat', username: 'SYSTEM', message: `Following ${username}.`, time: new Date().toLocaleTimeString() });
    } catch (error) { messageError(ctx.ws, 'Could not follow player: ' + error.message); }
    return;
  }
  if (data.type === 'unfollow') {
    try { ctx.bot?.pathfinder?.setGoal(null); } catch {}
    clearBotControls(ctx);
    return;
  }
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(origin && ALLOWED_ORIGINS.has(origin) ? 204 : 403);
  next();
});
app.get('/health', (_req, res) => res.json({ ok: true, service: 'JJ Bedrock Bot Cloud', activeSessions: sessions.size, maxSessions: MAX_SESSIONS, sessionLimitSeconds: Math.floor(SESSION_LIMIT_MS / 1000) }));
app.get('/', (_req, res) => res.status(200).type('text').send('JJ Bedrock Bot Cloud backend is running. The web interface is hosted separately.'));
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  if (!originAllowed(request.headers.origin)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
  if (sessions.size >= MAX_SESSIONS) { socket.write('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 30\r\n\r\n'); socket.destroy(); return; }
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
});

wss.on('connection', (ws) => {
  const ctx = { ws, bot: null, started: false, spawned: false, ended: false, lastHeartbeat: Date.now(), chatTimes: [], sessionTimer: null, snapshotTimer: null };
  sessions.set(ws, ctx);
  safeSend(ws, { type: 'status', state: 'ready', text: 'Controller connected. Configure your bot.' });
  ws.on('message', (buffer) => {
    try {
      const text = buffer.toString('utf8');
      if (text.length > 12_000) return messageError(ws, 'Message too large.');
      handleMessage(ctx, JSON.parse(text));
    } catch { messageError(ws, 'Invalid message format.'); }
  });
  ws.on('close', () => endSession(ctx, 'Browser disconnected'));
  ws.on('error', () => endSession(ctx, 'Browser connection error'));
});

const reaper = setInterval(() => {
  const now = Date.now();
  for (const ctx of sessions.values()) {
    if (now - ctx.lastHeartbeat > HEARTBEAT_TIMEOUT_MS) endSession(ctx, 'Browser heartbeat expired', true);
  }
}, 3000);
reaper.unref?.();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`JJ Bedrock Bot Cloud backend listening on ${PORT}`);
  console.log(`Allowlisted hosts configured: ${ALLOWED_HOSTS.size}; max sessions: ${MAX_SESSIONS}`);
  if (ALLOWED_HOSTS.size === 0) console.warn('No ALLOWED_SERVER_HOSTS set: bot launches are disabled until an owner-approved host is allowlisted.');
});

function shutdown() {
  for (const ctx of sessions.values()) endSession(ctx, 'Backend shutting down', true);
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
