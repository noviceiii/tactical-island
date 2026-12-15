import { describe, expect, it } from 'vitest';
import { UNIT_TYPES } from '../src/engine/data.js';
import { MISSIONS } from '../src/engine/campaign.js';
import { MAP_LIST } from '../src/engine/maps.js';
import { de } from '../src/client/i18n/de.js';
import { en } from '../src/client/i18n/en.js';
import { es } from '../src/client/i18n/es.js';
import { fr } from '../src/client/i18n/fr.js';
import { gsw } from '../src/client/i18n/gsw.js';
import { ja } from '../src/client/i18n/ja.js';
import { zh } from '../src/client/i18n/zh.js';
import { LANGUAGES, format } from '../src/client/i18n/index.js';

const CATALOGUES: Record<string, Record<string, string>> = { de, en, es, fr, gsw, ja, zh };
const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('language catalogues', () => {
  it('offers exactly the bundled catalogues', () => {
    expect(LANGUAGES.map((l) => l.code).sort()).toEqual(Object.keys(CATALOGUES).sort());
  });

  it('have the same keys and placeholders as German, and no empty texts', () => {
    const keys = Object.keys(de).sort();
    for (const [code, cat] of Object.entries(CATALOGUES)) {
      expect(Object.keys(cat).sort(), code).toEqual(keys);
      for (const key of keys) {
        expect(cat[key]!.trim().length, `${code}:${key}`).toBeGreaterThan(0);
        expect(placeholders(cat[key]!), `${code}:${key}`).toEqual(placeholders(de[key as keyof typeof de]));
      }
    }
  });

  it('cover all units, maps, missions and engine/server error codes', async () => {
    for (const t of UNIT_TYPES) expect(de).toHaveProperty([`unitName.${t}`]);
    for (const m of MAP_LIST) expect(de).toHaveProperty([`map.${m.id}.desc`]);
    for (const m of MISSIONS) {
      for (const part of ['title', 'briefing', 'tip', 'victory']) expect(de).toHaveProperty([`mission.${m.id}.${part}`]);
      m.opponents.forEach((_, i) => expect(de).toHaveProperty([`mission.${m.id}.opp${i + 1}`]));
    }
    const { readFileSync } = await import('node:fs');
    for (const file of ['src/engine/rules.ts', 'src/server/rooms.ts', 'src/server/main.ts', 'src/client/session.ts']) {
      for (const [, code] of readFileSync(file, 'utf8').matchAll(/'(err\.\w+)'/g)) expect(de, `${file}: ${code}`).toHaveProperty([code!]);
    }
  });

  it('formats placeholders', () => {
    expect(format('{a} + {b} = {c}', { a: 1, b: 2 })).toBe('1 + 2 = {c}');
  });
});
