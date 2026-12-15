// Human check with Cloudflare Turnstile.
//
// When TURNSTILE_SITEKEY and TURNSTILE_SECRET are set, the client shows a splash
// screen with the Turnstile widget. The server validates the token with Cloudflare
// (siteverify) and answers with a signed, HttpOnly session cookie. Without that
// cookie the WebSocket game endpoint refuses the connection. Without keys the check
// is off (local development, own servers that do not want it).

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const COOKIE_NAME = 'ti_human';
/** How long a solved check lasts. */
export const SESSION_SECONDS = 12 * 60 * 60;
/** Cloudflare's maximum token length. */
const MAX_TOKEN_LENGTH = 2048;
const MAX_BODY_BYTES = 4096;

export interface HumanCheckOptions {
  siteKey: string;
  secret: string;
  /** Key that signs the session cookie; random per process by default. */
  cookieKey?: Buffer;
  /** Siteverify endpoint; only tests point it elsewhere. */
  verifyUrl?: string;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export class HumanCheck {
  readonly siteKey: string;
  private readonly secret: string;
  private readonly key: Buffer;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly verifyUrl: string;

  constructor(opts: HumanCheckOptions) {
    this.siteKey = opts.siteKey;
    this.secret = opts.secret;
    this.key = opts.cookieKey ?? randomBytes(32);
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.verifyUrl = opts.verifyUrl ?? SITEVERIFY_URL;
  }

  /**
   * Reads TURNSTILE_SITEKEY / TURNSTILE_SECRET; null when the check is disabled.
   * TURNSTILE_VERIFY_URL replaces Cloudflare's endpoint in the browser smoke test.
   */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): HumanCheck | null {
    const siteKey = env.TURNSTILE_SITEKEY?.trim();
    const secret = env.TURNSTILE_SECRET?.trim();
    if (!siteKey || !secret) return null;
    return new HumanCheck({ siteKey, secret, verifyUrl: env.TURNSTILE_VERIFY_URL?.trim() || undefined });
  }

  /** Asks Cloudflare whether the widget token is valid (single use, 5 minutes). */
  async verify(token: string, remoteIp?: string): Promise<VerifyResult> {
    if (!token || token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'invalid-token' };
    const body: Record<string, string> = { secret: this.secret, response: token, idempotency_key: randomUUID() };
    if (remoteIp) body.remoteip = remoteIp;
    try {
      const res = await this.fetchImpl(this.verifyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
      if (data.success === true) return { ok: true };
      return { ok: false, reason: data['error-codes']?.join(',') || 'rejected' };
    } catch {
      return { ok: false, reason: 'siteverify-unreachable' };
    }
  }

  /** Signed cookie value: "<expiry seconds>.<hmac>". */
  issue(): string {
    const expires = Math.floor(this.now() / 1000) + SESSION_SECONDS;
    return `${expires}.${this.sign(String(expires))}`;
  }

  /** True when the request carries a valid, unexpired session cookie. */
  isHuman(cookieHeader: string | undefined): boolean {
    const value = readCookie(cookieHeader, COOKIE_NAME);
    if (!value) return false;
    const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value);
    if (!m) return false;
    if (Number(m[1]) * 1000 <= this.now()) return false;
    const expected = Buffer.from(this.sign(m[1]!));
    const given = Buffer.from(m[2]!);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.key).update(payload).digest('base64url');
  }
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/**
 * Client address for siteverify. Behind the local Apache proxy the last
 * X-Forwarded-For entry is the one Apache added; anything before it is client-supplied.
 */
export function clientIp(req: IncomingMessage): string | undefined {
  const forwarded = req.headers['x-forwarded-for'];
  const list = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return list[list.length - 1] ?? req.socket.remoteAddress ?? undefined;
}

function json(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(data));
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

/**
 * Handles GET /api/config and POST /api/human. Returns false for other paths.
 * `check` is null when the human check is disabled.
 */
export function handleHumanApi(check: HumanCheck | null, req: IncomingMessage, res: ServerResponse): boolean {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (path === '/api/config') {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method' });
      return true;
    }
    json(res, 200, { turnstileSiteKey: check?.siteKey ?? null, human: check ? check.isHuman(req.headers.cookie) : true });
    return true;
  }
  if (path === '/api/human') {
    if (req.method !== 'POST') {
      json(res, 405, { error: 'method' });
      return true;
    }
    if (!check) {
      json(res, 200, { ok: true });
      return true;
    }
    void readBody(req).then(async (body) => {
      let token = '';
      try {
        token = String((JSON.parse(body ?? '') as { token?: unknown }).token ?? '');
      } catch {
        /* handled below */
      }
      const result = await check.verify(token, clientIp(req));
      if (!result.ok) {
        json(res, 403, { ok: false, reason: result.reason });
        return;
      }
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      json(res, 200, { ok: true }, {
        'set-cookie': `${COOKIE_NAME}=${check.issue()}; Max-Age=${SESSION_SECONDS}; Path=/; HttpOnly; SameSite=Strict${secure}`,
      });
    });
    return true;
  }
  return false;
}
