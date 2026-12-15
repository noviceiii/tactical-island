// Runtime translation: German is bundled (default and fallback); every other
// language is a separate chunk that is only downloaded when selected.

import { de, type MessageKey, type Messages } from './de.js';

export type { MessageKey, Messages };

export const LANGUAGES = [
  { code: 'de', name: 'Deutsch' },
  { code: 'gsw', name: 'Schwiizerdütsch' },
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'zh', name: '中文' },
  { code: 'ja', name: '日本語' },
] as const;

export type Language = (typeof LANGUAGES)[number]['code'];

const LOADERS: Record<Exclude<Language, 'de'>, () => Promise<Messages>> = {
  gsw: () => import('./gsw.js').then((m) => m.gsw),
  en: () => import('./en.js').then((m) => m.en),
  fr: () => import('./fr.js').then((m) => m.fr),
  es: () => import('./es.js').then((m) => m.es),
  zh: () => import('./zh.js').then((m) => m.zh),
  ja: () => import('./ja.js').then((m) => m.ja),
};

const STORAGE_KEY = 'tactical-island.lang';

let messages: Messages = de;
let language: Language = 'de';

export function isLanguage(v: unknown): v is Language {
  return LANGUAGES.some((l) => l.code === v);
}

/** Fills {placeholders}; unknown placeholders stay visible to make mistakes obvious. */
export function format(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  return format(messages[key] ?? de[key] ?? key, vars);
}

/** Translates a key that arrives at run time (e.g. an error code from the server). */
export function tr(key: string, vars?: Record<string, string | number>): string {
  return key in de ? t(key as MessageKey, vars) : key;
}

export function currentLanguage(): Language {
  return language;
}

/** Stored choice, else the browser language, else German. */
export function preferredLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Storage may be unavailable (privacy mode).
  }
  for (const tag of typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'gsw') return 'gsw';
    if (isLanguage(base)) return base;
  }
  return 'de';
}

export async function setLanguage(code: Language): Promise<void> {
  messages = code === 'de' ? de : await LOADERS[code]();
  language = code;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Ignore: the choice then only lasts for this visit.
  }
  if (typeof document !== 'undefined') document.documentElement.lang = code === 'gsw' ? 'gsw' : code;
}
