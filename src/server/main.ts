// HTTP server for the built client plus the WebSocket game endpoint.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_MESSAGE_BYTES, parseClientMessage, type ServerMessage } from '../shared/protocol.js';
import { HumanCheck, handleHumanApi } from './human.js';
import { RoomManager, type Connection } from './rooms.js';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const here = fileURLToPath(new URL('.', import.meta.url));
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? join(here, '../../client'));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let path = normalize(decoded);
  if (path.endsWith('/') || path.endsWith(sep)) path += 'index.html';
  const file = resolve(STATIC_DIR, '.' + path);
  if (!file.startsWith(STATIC_DIR + sep) && file !== STATIC_DIR) {
    res.writeHead(403).end();
    return;
  }
  const target = existsSync(file) && statSync(file).isFile() ? file : join(STATIC_DIR, 'index.html');
  if (!existsSync(target)) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Client not built. Run "npm run build".');
    return;
  }
  const headers: Record<string, string> = {
    'content-type': MIME[extname(target)] ?? 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'cache-control': target.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else createReadStream(target).pipe(res);
}

const manager = new RoomManager();
const human = HumanCheck.fromEnv();
const server = createServer((req, res) => {
  if (!handleHumanApi(human, req, res)) serveStatic(req, res);
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

let nextId = 1;
const RATE_WINDOW_MS = 1000;
const RATE_LIMIT = 20;

wss.on('connection', (ws: WebSocket, req) => {
  const conn: Connection = {
    id: nextId++,
    send(msg: ServerMessage) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
  };
  // Online play needs a solved human check (signed cookie from /api/human).
  if (human && !human.isHuman(req.headers.cookie)) {
    conn.send({ t: 'error', message: 'err.notHuman' });
    ws.close(4401, 'human check required');
    return;
  }
  let windowStart = Date.now();
  let count = 0;
  let alive = true;
  ws.on('pong', () => {
    alive = true;
  });
  const ping = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, 30_000);

  ws.on('message', (data, isBinary) => {
    const now = Date.now();
    if (now - windowStart > RATE_WINDOW_MS) {
      windowStart = now;
      count = 0;
    }
    if (++count > RATE_LIMIT) {
      conn.send({ t: 'error', message: 'err.tooManyMessages' });
      return;
    }
    if (isBinary) return;
    const msg = parseClientMessage(data.toString());
    if (!msg) {
      conn.send({ t: 'error', message: 'err.invalidMessage' });
      return;
    }
    manager.handle(conn, msg);
  });
  ws.on('close', () => {
    clearInterval(ping);
    manager.disconnect(conn);
  });
});

const sweep = setInterval(() => manager.sweep(), 60_000);

server.listen(PORT, HOST, () => {
  console.log(`Tactical Island läuft auf http://localhost:${PORT} (static: ${STATIC_DIR}, Captcha: ${human ? 'an' : 'aus'})`);
});

function shutdown(): void {
  clearInterval(sweep);
  manager.dispose();
  wss.close();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
