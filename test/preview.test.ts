import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'src/client/index.html'), 'utf8');

function meta(attr: 'property' | 'name', key: string): string | undefined {
  const re = new RegExp(`<meta ${attr}="${key.replace(/[:.]/g, '\\$&')}" content="([^"]*)"`);
  return re.exec(html)?.[1];
}

describe('link preview', () => {
  it('has Open Graph and Twitter Card tags', () => {
    for (const key of ['og:type', 'og:title', 'og:description', 'og:image', 'og:image:alt']) {
      expect(meta('property', key), key).toBeTruthy();
    }
    expect(meta('name', 'twitter:card')).toBe('summary_large_image');
    expect(meta('name', 'twitter:image')).toBe(meta('property', 'og:image'));
  });

  it('points to a 1200x630 JPEG shipped with the client', () => {
    expect(meta('property', 'og:image')).toBe('./og-image.jpg');
    expect(meta('property', 'og:image:width')).toBe('1200');
    expect(meta('property', 'og:image:height')).toBe('630');
    const img = readFileSync(join(root, 'src/client/public/og-image.jpg'));
    expect(img.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    // Read the frame size from the first SOF marker.
    let i = 2;
    let size: [number, number] | undefined;
    while (i < img.length) {
      const marker = img[i + 1] ?? 0;
      const len = img.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc2) {
        size = [img.readUInt16BE(i + 7), img.readUInt16BE(i + 5)];
        break;
      }
      i += 2 + len;
    }
    expect(size).toEqual([1200, 630]);
    // Small enough for messengers that skip large previews.
    expect(img.length).toBeLessThan(300 * 1024);
  });
});
