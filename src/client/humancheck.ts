// Splash screen with the Cloudflare Turnstile human check.
// The server decides whether the check is on (GET /api/config) and validates the
// widget token (POST /api/human), which sets an HttpOnly session cookie.

import { currentLanguage, t, type Language } from './i18n/index.js';
import { el } from './ui.js';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export interface HumanConfig {
  /** Turnstile site key, or null when the server does not require the check. */
  siteKey: string | null;
  /** The browser already holds a valid session cookie. */
  human: boolean;
}

/** API address relative to the page, so the game also works under a sub path. */
function apiUrl(name: string): string {
  return new URL(`api/${name}`, document.baseURI).href;
}

/** Asks the server whether a human check is needed. Without a server (static hosting) there is none. */
export async function fetchHumanConfig(): Promise<HumanConfig> {
  try {
    const res = await fetch(apiUrl('config'), { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return { siteKey: null, human: true };
    const data = (await res.json()) as { turnstileSiteKey?: unknown; human?: unknown };
    const siteKey = typeof data.turnstileSiteKey === 'string' && data.turnstileSiteKey ? data.turnstileSiteKey : null;
    return { siteKey, human: siteKey === null || data.human === true };
  } catch {
    return { siteKey: null, human: true };
  }
}

/** Turnstile widget languages for our UI languages (Swiss German uses German). */
const WIDGET_LANG: Record<Language, string> = { de: 'de', gsw: 'de', en: 'en', fr: 'fr', es: 'es', zh: 'zh-cn', ja: 'ja' };

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('turnstile blocked'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

/**
 * Renders the splash into `app`. `header` is the title bar (logo, language choice).
 * Calls `onPass` once the server has accepted the check.
 */
export function showHumanCheck(app: HTMLElement, siteKey: string, header: HTMLElement, onPass: () => void): void {
  const box = el('div', { class: 'turnstile-box' });
  const status = el('p', { class: 'human-status', role: 'status' });
  app.replaceChildren(el('div', { class: 'screen splash' },
    header,
    el('section', { class: 'card splash-card' },
      el('h2', {}, t('human.title')),
      el('p', { class: 'lead' }, t('human.lead')),
      box,
      status)));

  let widgetId: string | null = null;
  const fail = (key: 'human.failed' | 'human.error'): void => {
    status.textContent = t(key);
    status.classList.add('error');
  };

  loadTurnstile().then((ts) => {
    widgetId = ts.render(box, {
      sitekey: siteKey,
      theme: 'light',
      language: WIDGET_LANG[currentLanguage()] ?? 'auto',
      callback: (token: string) => {
        status.classList.remove('error');
        status.textContent = t('human.checking');
        void fetch(apiUrl('human'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
        }).then((res) => {
          if (res.ok) {
            if (widgetId) ts.remove(widgetId);
            onPass();
          } else {
            fail('human.failed');
            if (widgetId) ts.reset(widgetId);
          }
        }).catch(() => {
          fail('human.error');
          if (widgetId) ts.reset(widgetId);
        });
      },
      'expired-callback': () => {
        if (widgetId) ts.reset(widgetId);
      },
      'error-callback': () => {
        fail('human.error');
      },
    });
  }).catch(() => fail('human.error'));
}
