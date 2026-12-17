// Browser smoke test: starts the built server, plays a local turn against the AI
// and a two-player online game setup. Usage: npm run build && npm run e2e
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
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
  // German UI by default; the language switch is tested separately.
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, locale: 'de-DE' });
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
  check(/^v\d+\.\d+\.\d+$/.test((await page.locator('.footer-note .version').textContent()) ?? ''), 'version shown in the menu');
  await page.getByRole('button', { name: 'Spiel starten' }).click();
  await page.waitForSelector('canvas.board');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/game-start.png` });
  // Select a unit and show its range.
  await page.keyboard.press('n');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/game-select.png` });
  check((await page.locator('.side h3').first().textContent())?.length > 0, 'unit panel shows selection');
  // Dossier and radio log can be minimized by button or key and restored.
  await page.locator('.side-tab .panel-toggle').click();
  const sideHidden = await page.locator('.side').isHidden();
  await page.keyboard.press('l');
  const logHidden = await page.locator('.log-lines').isHidden();
  await page.screenshot({ path: `${OUT}/panels-min.png` });
  await page.keyboard.press('i');
  await page.locator('.log-head .panel-toggle').click();
  check(sideHidden && logHidden && (await page.locator('.side').isVisible()) && (await page.locator('.log-lines').isVisible()),
    'dossier and radio log minimize and restore');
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
  await page.waitForFunction(() => document.querySelector('.hud-top .stat')?.textContent?.startsWith('Runde 2 '), null, { timeout: 60_000 });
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
  await camp.getByRole('button', { name: 'Starten', exact: true }).first().click();
  await camp.waitForSelector('.modal h2');
  check((await camp.locator('.modal h2').textContent()).includes('Landung'), 'campaign briefing shown');
  await camp.screenshot({ path: `${OUT}/campaign-briefing.png` });
  await camp.getByRole('button', { name: /Los geht/ }).click();
  await camp.close();

  // Music: the next-track button walks through the playlist.
  const mus = await newPage();
  await mus.goto(BASE);
  const before = await mus.locator('.track-title').textContent();
  await mus.getByRole('button', { name: 'Nächstes Stück' }).click();
  const after = await mus.locator('.track-title').textContent();
  check(before === 'Läuft: Brandung' && after === 'Läuft: Stahlflut', `next-track button switches music (${before} → ${after})`);

  await mus.getByLabel('Startmusik').selectOption('copper');
  await mus.getByLabel('Wiedergabe').selectOption('sequence');
  await mus.reload();
  check(await mus.locator('.track-title').textContent() === 'Läuft: Kupferkante'
    && await mus.getByLabel('Wiedergabe').inputValue() === 'sequence', 'start music and playback mode are chosen and kept');

  // Tutorial: coach walks through units and buildings, practical steps react to play.
  await mus.getByRole('button', { name: 'Lehrgang starten' }).click();
  await mus.waitForSelector('.coach');
  check((await mus.locator('.coach h3').textContent()).includes('Willkommen'), 'tutorial coach opens');
  await mus.locator('.coach').getByRole('button', { name: 'Weiter' }).click();
  await mus.keyboard.press('n');
  await mus.waitForFunction(() => document.querySelector('.coach h3')?.textContent === 'Die Geheimakte');
  check(true, 'tutorial advances when a unit is selected');
  await mus.screenshot({ path: `${OUT}/tutorial-dossier.png` });
  await mus.locator('.coach').getByRole('button', { name: 'Weiter' }).click();
  await mus.locator('.coach').getByRole('button', { name: 'Schritt überspringen' }).click();
  check(await mus.locator('.coach .coach-item').count() === 13, 'tutorial lists all 13 unit types');
  await mus.screenshot({ path: `${OUT}/tutorial-units.png` });
  await mus.locator('.coach').getByRole('button', { name: 'Weiter' }).click();
  check(await mus.locator('.coach .coach-item').count() === 5, 'tutorial explains all 5 building types');
  await mus.screenshot({ path: `${OUT}/tutorial-buildings.png` });
  // Surrender: G asks for confirmation, then ends the game.
  await mus.keyboard.press('g');
  await mus.waitForSelector('.modal h2');
  check((await mus.locator('.modal h2').textContent()) === 'Wirklich aufgeben?', 'surrender asks for confirmation');
  await mus.locator('.modal').getByRole('button', { name: 'Weiterkämpfen' }).click();
  check(await mus.locator('.modal').count() === 0, 'surrender can be cancelled');
  await mus.locator('.hud-menu .resign').click();
  await mus.locator('.modal').getByRole('button', { name: /Aufgeben/ }).click();
  await mus.waitForFunction(() => document.querySelector('.modal h2')?.textContent?.includes('gewinnt'), null, { timeout: 10_000 });
  check(true, 'surrender button ends the game');
  await mus.screenshot({ path: `${OUT}/surrender.png` });
  await mus.close();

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
  await sim.waitForFunction(() => document.querySelector('.hud-top .stat')?.textContent?.startsWith('Runde 2 '), null, { timeout: 60_000 });
  await sim.waitForTimeout(800);
  await sim.screenshot({ path: `${OUT}/simultaneous.png` });
  check(true, 'simultaneous mode reached round 2');
  await sim.close();

  // Game modes: four players in teams of two, capture the flag.
  const modes = await newPage();
  await modes.goto(BASE);
  await modes.getByLabel('Anzahl Spieler').first().selectOption('4');
  await modes.getByLabel('Allianzen').first().selectOption('teams');
  await modes.getByLabel('Siegbedingung').first().selectOption('flag');
  check(await modes.getByText('Team A: Plätze 1 und 2').first().isVisible(), 'teams hint shown in setup');
  await modes.getByRole('button', { name: 'Spiel starten' }).click();
  await modes.waitForSelector('canvas.board');
  await modes.waitForFunction(() => document.querySelector('.hud-top')?.textContent?.includes('Team A'));
  await modes.waitForTimeout(600);
  await modes.screenshot({ path: `${OUT}/teams-flag.png` });
  check(true, 'teams + capture-the-flag game started');
  await modes.close();

  // Languages: switch through all of them, then check the choice survives a reload.
  const lang = await newPage();
  await lang.goto(BASE);
  const titles = [['en', 'Local game'], ['fr', 'Partie locale'], ['es', 'Partida local'], ['zh', '本地游戏'],
    ['ja', 'ローカル対戦'], ['gsw', 'Lokals Spiil'], ['de', 'Lokales Spiel']];
  let switched = 0;
  for (const [code, title] of titles) {
    await lang.locator('.lang-select').selectOption(code);
    await lang.getByRole('heading', { name: title }).waitFor({ timeout: 10_000 });
    if ((await lang.evaluate(() => document.documentElement.lang)) === code) switched++;
  }
  check(switched === titles.length, `all ${titles.length} languages switch the menu`);
  await lang.locator('.lang-select').selectOption('ja');
  await lang.getByRole('heading', { name: 'ローカル対戦' }).waitFor();
  await lang.reload();
  await lang.getByRole('heading', { name: 'ローカル対戦' }).waitFor({ timeout: 10_000 });
  await lang.screenshot({ path: `${OUT}/menu-ja.png` });
  check(true, 'language choice survives a reload');
  await lang.close();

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

  // Human check: a second server with Turnstile keys. Cloudflare is replaced by a local
  // siteverify stub and a widget stub, so the test runs offline.
  const verifyCalls = [];
  const verify = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      verifyCalls.push(JSON.parse(body));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true }));
    });
  });
  await new Promise((r) => verify.listen(8126, '127.0.0.1', r));
  const guarded = spawn(process.execPath, ['dist/server/server/main.js'], {
    env: {
      ...process.env, PORT: '8125',
      TURNSTILE_SITEKEY: '1x00000000000000000000AA', TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
      TURNSTILE_VERIFY_URL: 'http://127.0.0.1:8126/siteverify',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => guarded.stdout.on('data', (d) => String(d).includes('läuft') && resolve()));
  try {
    const hc = await newPage();
    await hc.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.turnstile = {
        render(box, o) { const b = document.createElement('button'); b.textContent = 'Ich bin ein Mensch';
          b.onclick = () => o.callback('XXXX.DUMMY.TOKEN.XXXX'); box.append(b); return 'w1'; },
        reset() {}, remove() {} };`,
    }));
    await hc.goto('http://localhost:8125');
    await hc.waitForSelector('.splash-card h2');
    check((await hc.locator('.splash-card h2').textContent()) === 'Kurze Kontrolle am Hafentor', 'human check splash shown before the menu');
    const wsBefore = await hc.evaluate(() => new Promise((resolve) => {
      const ws = new WebSocket(`ws://${location.host}/ws`);
      ws.onmessage = (e) => resolve(JSON.parse(e.data).message);
      ws.onclose = () => resolve('closed');
    }));
    check(wsBefore === 'err.notHuman', `online server refuses unchecked visitors (${wsBefore})`);
    await hc.screenshot({ path: `${OUT}/human-check.png` });
    await hc.getByRole('button', { name: 'Ich bin ein Mensch' }).click();
    await hc.getByRole('button', { name: 'Spiel starten' }).waitFor();
    check(verifyCalls.length === 1 && verifyCalls[0].response === 'XXXX.DUMMY.TOKEN.XXXX'
      && verifyCalls[0].secret === '1x0000000000000000000000000000000AA', 'token verified on the server, menu opens');
    await hc.reload();
    await hc.getByRole('button', { name: 'Spiel starten' }).waitFor();
    check(await hc.locator('.splash-card').count() === 0, 'solved check is remembered after reload');
    const wsAfter = await hc.evaluate(() => new Promise((resolve) => {
      const ws = new WebSocket(`ws://${location.host}/ws`);
      ws.onmessage = (e) => resolve(JSON.parse(e.data).message ?? 'message');
      ws.onclose = () => resolve('closed');
      ws.onopen = () => setTimeout(() => resolve(ws.readyState === 1 ? 'open' : 'closed'), 500);
    }));
    check(wsAfter === 'open', `online server accepts checked visitors (${wsAfter})`);
    await hc.close();
  } finally {
    guarded.kill();
    verify.close();
  }
} catch (err) {
  console.error(err);
  failed = true;
} finally {
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
