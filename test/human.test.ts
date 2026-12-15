import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { COOKIE_NAME, HumanCheck, SESSION_SECONDS, SITEVERIFY_URL, handleHumanApi, readCookie } from '../src/server/human.js';

function fakeFetch(success: boolean, calls: Array<{ url: string; body: Record<string, string> }> = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, string> });
    return new Response(JSON.stringify(success ? { success: true } : { success: false, 'error-codes': ['invalid-input-response'] }), {
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('HumanCheck', () => {
  it('is off without keys', () => {
    expect(HumanCheck.fromEnv({})).toBeNull();
    expect(HumanCheck.fromEnv({ TURNSTILE_SITEKEY: 'a' })).toBeNull();
    expect(HumanCheck.fromEnv({ TURNSTILE_SITEKEY: 'a', TURNSTILE_SECRET: 'b' })?.siteKey).toBe('a');
  });

  it('sends token, secret and client IP to siteverify', async () => {
    const calls: Array<{ url: string; body: Record<string, string> }> = [];
    const check = new HumanCheck({ siteKey: 's', secret: 'top', fetchImpl: fakeFetch(true, calls) });
    expect(await check.verify('tok', '203.0.113.5')).toEqual({ ok: true });
    expect(calls[0]!.url).toBe(SITEVERIFY_URL);
    expect(calls[0]!.body).toMatchObject({ secret: 'top', response: 'tok', remoteip: '203.0.113.5' });
    expect(calls[0]!.body.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects refused, empty and oversized tokens', async () => {
    const check = new HumanCheck({ siteKey: 's', secret: 'x', fetchImpl: fakeFetch(false) });
    expect(await check.verify('tok')).toEqual({ ok: false, reason: 'invalid-input-response' });
    expect((await check.verify('')).ok).toBe(false);
    expect((await check.verify('x'.repeat(2049))).ok).toBe(false);
  });

  it('accepts only its own unexpired, untampered cookie', () => {
    let now = 1_000_000_000_000;
    const check = new HumanCheck({ siteKey: 's', secret: 'x', now: () => now });
    const value = check.issue();
    expect(check.isHuman(`a=1; ${COOKIE_NAME}=${value}`)).toBe(true);
    expect(check.isHuman(undefined)).toBe(false);
    expect(check.isHuman(`${COOKIE_NAME}=${value.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))}`)).toBe(false);
    expect(check.isHuman(`${COOKIE_NAME}=9${value}`)).toBe(false);
    const other = new HumanCheck({ siteKey: 's', secret: 'x', now: () => now });
    expect(other.isHuman(`${COOKIE_NAME}=${value}`)).toBe(false);
    now += SESSION_SECONDS * 1000 + 1;
    expect(check.isHuman(`${COOKIE_NAME}=${value}`)).toBe(false);
  });
});

describe('human API', () => {
  let server: Server | null = null;
  afterEach(() => server?.close());

  async function start(check: HumanCheck | null): Promise<string> {
    server = createServer((req, res) => {
      if (!handleHumanApi(check, req, res)) res.writeHead(404).end();
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it('reports the check as off without keys', async () => {
    const base = await start(null);
    expect(await (await fetch(`${base}/api/config`)).json()).toEqual({ turnstileSiteKey: null, human: true });
  });

  it('issues a session cookie after a valid token', async () => {
    const check = new HumanCheck({ siteKey: 'site', secret: 'x', fetchImpl: fakeFetch(true) });
    const base = await start(check);
    expect(await (await fetch(`${base}/api/config`)).json()).toEqual({ turnstileSiteKey: 'site', human: false });
    const res = await fetch(`${base}/api/human`, { method: 'POST', body: JSON.stringify({ token: 'tok' }) });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookie = `${COOKIE_NAME}=${readCookie(setCookie.split(';')[0], COOKIE_NAME)}`;
    expect(check.isHuman(cookie)).toBe(true);
    expect(await (await fetch(`${base}/api/config`, { headers: { cookie } })).json()).toEqual({ turnstileSiteKey: 'site', human: true });
  });

  it('refuses a rejected token without a cookie', async () => {
    const base = await start(new HumanCheck({ siteKey: 'site', secret: 'x', fetchImpl: fakeFetch(false) }));
    const res = await fetch(`${base}/api/human`, { method: 'POST', body: JSON.stringify({ token: 'bad' }) });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});
