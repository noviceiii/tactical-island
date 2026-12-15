// Browser smoke test: starts the built server, plays a local turn against the AI
// and a two-player online game setup. Usage: npm run build && npm run e2e
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PORT = 8123;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.E2E_OUT ?? 'e2e-output';
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, ['dist/server/server/main.js'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes('läuft') && resolve());
  server.on('exit', (code) => reject(new Error(`server exited ${code}`)));
});

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
async function newPage() {
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return page;
}

let failed = false;
const check = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed = true;
};

try {
  // Local game vs AI.
  const page = await newPage();
  await page.goto(BASE);
  await page.screenshot({ path: `${OUT}/menu.png` });
  await page.getByRole('button', { name: 'Spiel starten' }).click();
  await page.waitForSelector('canvas.board');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/game-start.png` });
  // Select a unit and show its range.
  await page.keyboard.press('n');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/game-select.png` });
  check((await page.locator('.side h3').first().textContent())?.length > 0, 'unit panel shows selection');
  const readyBefore = await page.locator('.bottom-bar .btn').first().textContent();
  const sample = await page.locator('.game').getAttribute('data-reach-sample');
  const [sx, sy] = sample.split(',').map(Number);
  await page.mouse.click(sx, sy);
  await page.waitForTimeout(900);
  const readyAfter = await page.locator('.bottom-bar .btn').first().textContent();
  check(readyBefore !== readyAfter, `unit moved by click (${readyBefore.trim()} → ${readyAfter.trim()})`);
  await page.screenshot({ path: `${OUT}/game-moved.png` });
  // End both phases; the AI plays and it is our turn again in round 2.
  await page.keyboard.press('Escape');
  await page.keyboard.press(' ');
  await page.keyboard.press(' ');
  await page.waitForFunction(() => document.querySelector('.hud-top .stat b')?.textContent === '2', null, { timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector('.bottom-bar .btn.primary')?.hasAttribute('disabled'), null, { timeout: 60_000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/game-round2.png` });
  check(true, 'AI turn completed, round 2 reached');
  await page.keyboard.press('?');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/help.png` });
  check(await page.locator('.modal h2', { hasText: 'Hilfe' }).isVisible(), 'help dialog opens');

  // Audio: render both soundtracks offline and check they are audible and finite.
  const levels = await page.evaluate(() => window.__tacticalIslandAudioTest(4));
  check(Object.values(levels).every((v) => Number.isFinite(v.rms) && v.rms > 0.01 && v.peak < 1), `soundtracks render audible, unclipped audio ${JSON.stringify(levels)}`);

  // Campaign mission 1 starts with a briefing.
  const camp = await newPage();
  await camp.goto(BASE);
  await camp.getByRole('button', { name: 'Starten' }).first().click();
  await camp.waitForSelector('.modal h2');
  check((await camp.locator('.modal h2').textContent()).includes('Landung'), 'campaign briefing shown');
  await camp.screenshot({ path: `${OUT}/campaign-briefing.png` });
  await camp.getByRole('button', { name: /Los geht/ }).click();
  await camp.close();

  // Simultaneous local game: AI acts while it is our phase.
  const sim = await newPage();
  await sim.goto(BASE);
  await sim.getByLabel('Spielmodus').first().selectOption('simultaneous');
  await sim.getByRole('button', { name: 'Spiel starten' }).click();
  await sim.waitForSelector('canvas.board');
  await sim.waitForFunction(() => document.querySelector('.hud-top')?.textContent?.includes('Alle gleichzeitig'));
  await sim.keyboard.press(' ');
  // Our move phase is done; the attack phase starts once the AI is ready too.
  await sim.waitForFunction(() => document.querySelector('.phases .on')?.textContent?.includes('Angriff')
    && !document.querySelector('.bottom-bar .btn.primary')?.hasAttribute('disabled'), null, { timeout: 60_000 });
  await sim.keyboard.press(' ');
  await sim.waitForFunction(() => document.querySelector('.hud-top .stat b')?.textContent === '2', null, { timeout: 60_000 });
  await sim.waitForTimeout(800);
  await sim.screenshot({ path: `${OUT}/simultaneous.png` });
  check(true, 'simultaneous mode reached round 2');
  await sim.close();

  // Online: host + guest.
  const host = await newPage();
  await host.goto(BASE);
  await host.getByLabel('Dein Name').fill('Host');
  await host.getByRole('button', { name: 'Raum erstellen' }).click();
  await host.waitForSelector('.code');
  await host.waitForFunction(() => (document.querySelector('.code')?.textContent ?? '').length === 6);
  const code = await host.locator('.code').textContent();
  check(/^[A-Z2-9]{6}$/.test(code ?? ''), `room created (${code})`);
  await host.getByLabel('Platz 2').selectOption('open');
  const guest = await newPage();
  await guest.goto(`${BASE}/?room=${code}`);
  await guest.getByLabel('Dein Name').fill('Gast');
  await guest.getByRole('button', { name: 'Beitreten' }).click();
  await host.waitForFunction(() => document.body.textContent?.includes('Gast'));
  await host.screenshot({ path: `${OUT}/lobby.png` });
  await host.getByRole('button', { name: 'Spiel starten' }).click();
  await host.waitForSelector('canvas.board');
  await guest.waitForSelector('canvas.board');
  check(true, 'both players entered the online game');
  await host.keyboard.press(' ');
  await host.keyboard.press(' ');
  await guest.waitForFunction(() => !document.querySelector('.bottom-bar .btn.primary')?.hasAttribute('disabled'), null, { timeout: 10_000 });
  await guest.waitForTimeout(600);
  await guest.screenshot({ path: `${OUT}/online-guest.png` });
  check(true, 'turn passed to the guest');
  // Reload restores the seat.
  await guest.reload();
  await guest.getByRole('button', { name: /Zurück in Raum/ }).click();
  await guest.waitForSelector('canvas.board');
  check(true, 'guest resumed after reload');
} catch (err) {
  console.error(err);
  failed = true;
} finally {
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
