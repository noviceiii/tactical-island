// App shell: main menu, local game setup, online lobby and the game screen.

// Self-hosted web fonts (OFL-1.1 / Apache-2.0); bundled by Vite, no external requests.
import '@fontsource/fredoka/400.css';
import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/fredoka/700.css';
import '@fontsource/special-elite/400.css';
import { MISSIONS, isUnlocked, type Mission } from '../engine/campaign.js';
import { MAP_LIST } from '../engine/maps.js';
import { DEFAULT_RULES, type AiLevel, type GameRules, type PlayerSetup } from '../engine/types.js';
import { audio, renderSelfTest, renderTrackWavBase64 } from './audio.js';
import type { LobbyInfo } from '../shared/protocol.js';
import { GameView, audioControls, mapName, type GameViewOptions } from './gameview.js';
import { LANGUAGES, currentLanguage, preferredLanguage, setLanguage, t, tr, type Language, type MessageKey } from './i18n/index.js';
import { fetchHumanConfig, showHumanCheck } from './humancheck.js';
import { LocalSession, OnlineSession, clearStoredSession, loadStoredSession } from './session.js';
import { factionColor, logoSvg } from './sprites.js';
import { el, select, toast } from './ui.js';
import { APP_VERSION } from './version.js';

const app = document.getElementById('app')!;
const NAME_KEY = 'tactical-island.name';
const levels = (): Array<[AiLevel, string]> => (['easy', 'normal', 'hard'] as const).map((l) => [l, t(`ai.${l}`)]);
const faction = (i: number): string => t(`faction.${i}` as MessageKey);
/** Mission texts by key, e.g. mt(m, 'title'). */
const mt = (m: Mission, part: 'title' | 'briefing' | 'tip' | 'victory' | 'opp1' | 'opp2' | 'opp3'): string => tr(`mission.${m.id}.${part}`);

let currentGame: GameView | null = null;
const PROGRESS_KEY = 'tactical-island.campaign';

function campaignProgress(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function completeMission(id: string): void {
  const done = campaignProgress();
  done.add(id);
  localStorage.setItem(PROGRESS_KEY, JSON.stringify([...done]));
}

/** Rule controls shared by the local setup and the online lobby. */
function rulesControls(rules: GameRules, players: number, onChange: (r: GameRules) => void, disabled = false): HTMLElement {
  const pick = <K extends 'turnMode' | 'alliance' | 'objective'>(key: K, options: Array<[GameRules[K], MessageKey]>, label: MessageKey): HTMLSelectElement => {
    const sel = select(options.map(([v, k]) => [v, t(k)]), rules[key], (v) => onChange({ ...rules, [key]: v as GameRules[K] }), t(label));
    sel.disabled = disabled;
    sel.title = t(label);
    return sel;
  };
  const check = (label: MessageKey, key: 'infiniteAmmo' | 'infiniteFuel'): HTMLElement => {
    const box = el('input', { type: 'checkbox' });
    box.checked = rules[key];
    box.disabled = disabled;
    box.addEventListener('change', () => onChange({ ...rules, [key]: box.checked }));
    return el('label', { class: 'row' }, box, t(label));
  };
  const alliance = pick('alliance', [['ffa', 'rules.ffa'], ['teams', 'rules.teams']], 'rules.alliance');
  const note = rules.alliance === 'teams' ? t(players >= 3 ? 'rules.teamsHint' : 'rules.teamsNeedThree') : '';
  return el('div', { class: 'stack', style: 'gap:.4rem;margin:.4rem 0' },
    pick('turnMode', [['sequential', 'rules.sequential'], ['simultaneous', 'rules.simultaneous']], 'rules.turnMode'),
    el('div', { class: 'row' }, alliance, pick('objective', [['hq', 'rules.hq'], ['flag', 'rules.flag']], 'rules.objective')),
    note ? el('p', { class: 'muted', style: 'margin:0;font-size:.85rem' }, note) : null,
    el('div', { class: 'row' }, check('rules.infiniteAmmo', 'infiniteAmmo'), check('rules.infiniteFuel', 'infiniteFuel')));
}

function playerName(): string {
  return localStorage.getItem(NAME_KEY) ?? '';
}

function hero(onLanguage: () => void = showMenu): HTMLElement {
  const h = el('header', { class: 'hero' });
  h.innerHTML = `${logoSvg()}<div><h1>Tactical Island</h1><p></p></div>`;
  h.querySelector('p')!.textContent = t('app.tagline');
  const lang = select(LANGUAGES.map((l) => [l.code, l.name]), currentLanguage(), (v) => {
    void setLanguage(v as Language).then(() => onLanguage());
  }, t('app.language'));
  lang.title = t('app.language');
  lang.classList.add('lang-select');
  h.append(lang);
  return h;
}

// ------------------------------------------------------------------- menu

interface LocalSlot {
  kind: 'human' | 'ai';
  level: AiLevel;
  name: string;
}

function showMenu(): void {
  currentGame?.dispose();
  currentGame = null;
  const params = new URLSearchParams(location.search);
  const roomFromUrl = params.get('room')?.toUpperCase() ?? '';

  // Local game card.
  let mapId = 'twin-reef';
  let fog = true;
  let rules: GameRules = { ...DEFAULT_RULES };
  const rulesHost = el('div');
  const renderRules = (): void => {
    rulesHost.replaceChildren(rulesControls(rules, slots.length, (r) => {
      rules = r;
      renderRules();
    }));
  };
  const slots: LocalSlot[] = [
    { kind: 'human', level: 'normal', name: playerName() || t('common.player', { n: 1 }) },
    { kind: 'ai', level: 'normal', name: '' },
  ];
  renderRules();
  const slotBox = el('div', { class: 'slots' });
  const mapInfo = el('p', { class: 'muted', style: 'margin:.2rem 0 0;font-size:.85rem' });
  const countSel = select(['2', '3', '4'].map((n) => [n, t('common.players', { n })]), '2', (v) => {
    const n = Number(v);
    while (slots.length < n) slots.push({ kind: 'ai', level: 'normal', name: '' });
    slots.length = n;
    const info = MAP_LIST.find((m) => m.id === mapId)!;
    if (n > info.maxPlayers) mapId = 'four-winds';
    renderMapSel();
    renderSlots();
    renderRules();
  }, t('common.playerCount'));
  const mapSelHost = el('span');
  const renderMapSel = (): void => {
    const n = slots.length;
    const opts = MAP_LIST.filter((m) => n >= m.minPlayers && n <= m.maxPlayers).map((m) => [m.id, mapName(m.id, m.name)] as [string, string]);
    mapSelHost.replaceChildren(select(opts, mapId, (v) => {
      mapId = v;
      renderMapSel();
    }, t('common.map')));
    mapInfo.textContent = tr(`map.${mapId}.desc`);
  };
  const renderSlots = (): void => {
    slotBox.replaceChildren(...slots.map((s, i) => {
      const nameInput = el('input', { type: 'text', value: s.kind === 'human' ? s.name : '', placeholder: faction(i), 'aria-label': t('local.nameLabel', { n: i + 1 }), maxlength: '24' });
      nameInput.addEventListener('input', () => (s.name = nameInput.value));
      nameInput.disabled = s.kind === 'ai';
      return el('div', { class: 'slot' },
        el('span', { class: 'dot', style: `background:${factionColor(i)}` }),
        s.kind === 'human' ? nameInput : el('span', { class: 'name muted' }, t('local.computerName', { faction: faction(i) })),
        select([['human', t('common.human')], ['ai', t('common.computer')]], s.kind, (v) => {
          s.kind = v as 'human' | 'ai';
          if (s.kind === 'human' && !s.name) s.name = t('common.player', { n: i + 1 });
          renderSlots();
        }, t('local.typeLabel', { n: i + 1 })),
        s.kind === 'ai' ? select(levels(), s.level, (v) => (s.level = v as AiLevel), t('local.levelLabel', { n: i + 1 })) : el('span'),
      );
    }));
  };
  renderMapSel();
  renderSlots();
  const fogBox = el('input', { type: 'checkbox', id: 'fog-local' });
  fogBox.checked = fog;
  fogBox.addEventListener('change', () => (fog = fogBox.checked));

  const startLocal = (): void => {
    const players: PlayerSetup[] = slots.map((s, i) => ({
      name: s.kind === 'human' ? (s.name.trim() || t('common.player', { n: i + 1 })) : t('local.aiName', { faction: faction(i) }),
      kind: s.kind,
      aiLevel: s.level,
    }));
    const firstHuman = players.find((p) => p.kind === 'human');
    if (firstHuman) localStorage.setItem(NAME_KEY, firstHuman.name);
    const effective: GameRules = { ...rules, alliance: players.length >= 3 ? rules.alliance : 'ffa' };
    const session = new LocalSession({ mapId, players, fog, rules: effective, seed: Math.floor(Math.random() * 2 ** 31) });
    startGame(session, { onExit: () => showMenu() });
    session.start();
  };

  const localCard = el('section', { class: 'card' },
    el('h2', {}, t('local.title')),
    el('p', { class: 'lead' }, t('local.lead')),
    el('div', { class: 'row' }, countSel, mapSelHost),
    mapInfo,
    slotBox,
    rulesHost,
    el('div', { class: 'row', style: 'justify-content:space-between' },
      el('label', { class: 'row', for: 'fog-local' }, fogBox, t('common.fog')),
      el('button', { class: 'btn primary', onclick: startLocal }, t('common.start'))),
  );

  // Online card.
  const nameInput = el('input', { type: 'text', value: playerName(), placeholder: t('online.yourName'), 'aria-label': t('online.yourName'), maxlength: '24' });
  const codeInput = el('input', { type: 'text', value: roomFromUrl, placeholder: t('online.code'), 'aria-label': t('online.code'), maxlength: '6', style: 'text-transform:uppercase;width:8rem' });
  const sizeSel = select(['2', '3', '4'].map((n) => [n, t('common.seats', { n })]), '2', () => undefined, t('common.seatCount'));
  const name = (): string => {
    const n = nameInput.value.trim() || t('common.playerDefault');
    localStorage.setItem(NAME_KEY, n);
    return n;
  };
  const stored = loadStoredSession();
  const onlineCard = el('section', { class: 'card' },
    el('h2', {}, t('online.title')),
    el('p', { class: 'lead' }, t('online.lead')),
    el('div', { class: 'stack' },
      nameInput,
      el('div', { class: 'row' }, sizeSel,
        el('button', { class: 'btn primary', onclick: () => goOnline(new OnlineSession({ t: 'create', name: name(), players: Number(sizeSel.value) })) }, t('online.create'))),
      el('div', { class: 'row' }, codeInput,
        el('button', {
          class: 'btn',
          onclick: () => {
            const code = codeInput.value.trim().toUpperCase();
            if (code.length !== 6) {
              toast(t('online.codeInvalid'), 'error');
              return;
            }
            goOnline(new OnlineSession({ t: 'join', code, name: name() }));
          },
        }, t('online.join'))),
      stored ? el('button', { class: 'btn', onclick: () => goOnline(new OnlineSession({ t: 'resume', code: stored.code, token: stored.token })) }, t('online.resume', { code: stored.code })) : null,
    ),
  );

  const done = campaignProgress();
  const campaignCard = el('section', { class: 'card' },
    el('h2', {}, t('campaign.heading', { title: t('campaign.title') })),
    el('p', { class: 'lead' }, t('campaign.lead', { done: done.size, total: MISSIONS.length })),
    el('div', { class: 'slot tutorial-slot', style: 'grid-template-columns:14px 1fr auto' },
      el('span', { class: 'dot', style: 'background:#49c6b6' }),
      el('span', { class: 'name', title: t('tut.menuLead') }, t('tut.menuTitle')),
      el('button', { class: `btn small ${done.size === 0 ? 'primary' : ''}`, onclick: () => startTutorial() }, t('tut.start'))),
    el('div', { class: 'slots' }, ...MISSIONS.map((m, i) => {
      const unlocked = isUnlocked(i, done);
      const btn = el('button', { class: `btn small ${unlocked && !done.has(m.id) && done.size > 0 ? 'primary' : ''}`, onclick: () => startMission(m) },
        done.has(m.id) ? t('campaign.replay') : t('campaign.start'));
      btn.disabled = !unlocked;
      return el('div', { class: 'slot', style: 'grid-template-columns:14px 1fr auto' },
        el('span', { class: 'dot', style: `background:${done.has(m.id) ? '#5fd68a' : unlocked ? '#f2b84b' : '#3a4a5e'}` }),
        el('span', { class: `name ${unlocked ? '' : 'muted'}` }, mt(m, 'title')), btn);
    })),
  );
  const audioCard = el('section', { class: 'card' },
    el('h2', {}, t('audio.title')),
    el('p', { class: 'lead' }, t('audio.lead')),
    audioControls(true),
  );

  const screen = el('div', { class: 'screen' },
    hero(),
    el('main', { class: 'cards' }, campaignCard, localCard, onlineCard, audioCard),
    footer(),
  );
  app.replaceChildren(screen);
  audio.scene('menu');
  if (roomFromUrl) codeInput.focus();
}

function footer(): HTMLElement {
  const [before, after] = t('app.footer').split('{key}');
  return el('p', { class: 'footer-note' }, before ?? '', el('kbd', {}, '?'), after ?? '',
    el('span', { class: 'version' }, `v${APP_VERSION}`));
}

function startMission(m: Mission): void {
  const name = playerName() || t('campaign.commander');
  const players: PlayerSetup[] = [
    { name, kind: 'human', startEnergy: m.playerEnergy },
    ...m.opponents.map((o, i) => ({
      name: mt(m, `opp${i + 1}` as 'opp1'), kind: 'ai' as const, aiLevel: o.aiLevel, startEnergy: o.startEnergy,
    })),
  ];
  const session = new LocalSession({ mapId: m.mapId, players, fog: m.fog, rules: { ...DEFAULT_RULES, ...m.rules }, seed: m.seed, turnLimit: m.turnLimit });
  const index = MISSIONS.indexOf(m);
  startGame(session, {
    onExit: () => showMenu(),
    intro: { title: mt(m, 'title'), text: mt(m, 'briefing'), tip: mt(m, 'tip') },
    onGameOver: (won) => {
      if (!won) return { label: t('campaign.retry'), run: () => startMission(m) };
      completeMission(m.id);
      toast(mt(m, 'victory'));
      const next = MISSIONS[index + 1];
      return next ? { label: t('campaign.next'), run: () => startMission(next) } : null;
    },
  });
  session.start();
}

/** Guided tutorial: a real game on a small map against a gentle opponent. */
function startTutorial(): void {
  const players: PlayerSetup[] = [
    { name: playerName() || t('campaign.commander'), kind: 'human', startEnergy: 900 },
    { name: t('tut.opponent'), kind: 'ai', aiLevel: 'easy', startEnergy: 200 },
  ];
  const session = new LocalSession({
    mapId: 'twin-reef', players, fog: false, seed: 11, turnLimit: 60,
    rules: { ...DEFAULT_RULES, turnMode: 'sequential', alliance: 'ffa', objective: 'hq' },
  });
  startGame(session, { onExit: () => showMenu(), tutorial: true });
  session.start();
}

// ------------------------------------------------------------------ online

function goOnline(session: OnlineSession): void {
  let lobbyScreen: { render: (l: LobbyInfo, seat: number) => void; chat: (from: string, text: string) => void } | null = null;
  let inGame = false;
  session.onError = (m) => toast(tr(m), 'error');
  session.onLeft = () => {
    history.replaceState(null, '', location.pathname);
    showMenu();
  };
  session.onConnection = (ok) => {
    if (!ok) toast(t('online.connectionLost'), 'error');
  };
  session.onLobby = (lobby, seat) => {
    // Once started, a 'game' message carries everything the game screen needs.
    if (lobby.started) return;
    if (!lobbyScreen) lobbyScreen = buildLobby(session);
    lobbyScreen.render(lobby, seat);
  };
  session.onChat = (from, text) => lobbyScreen?.chat(from, text);
  session.onUpdate = (u) => {
    if (inGame) return;
    inGame = true;
    lobbyScreen = null;
    startGame(session, { onExit: () => showMenu() });
    // The game view replaced onUpdate; feed it the first update.
    session.onUpdate?.(u);
    session.onChat = (from, text) => toast(`${from}: ${text}`);
  };
  app.replaceChildren(el('div', { class: 'screen' }, hero(), el('p', { class: 'muted', style: 'text-align:center' }, t('online.connecting'))));
}

function buildLobby(session: OnlineSession): { render: (l: LobbyInfo, seat: number) => void; chat: (from: string, text: string) => void } {
  const slotBox = el('div', { class: 'slots' });
  const settings = el('div', { class: 'stack', style: 'gap:.3rem' });
  const codeBox = el('div', { class: 'code' });
  const startBtn = el('button', { class: 'btn primary', onclick: () => session.message({ t: 'start' }) }, t('common.start'));
  const chatLog = el('div', { class: 'chat-log', 'aria-live': 'polite' });
  const chatInput = el('input', { type: 'text', placeholder: t('lobby.message'), maxlength: '200', 'aria-label': t('lobby.chatLabel') });
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && chatInput.value.trim()) {
      session.chat(chatInput.value);
      chatInput.value = '';
    }
  });
  const status = el('p', { class: 'muted' });
  const copyBtn = el('button', {
    class: 'btn small',
    onclick: async () => {
      const url = `${location.origin}${location.pathname}?room=${session.code}`;
      try {
        await navigator.clipboard.writeText(url);
        toast(t('lobby.linkCopied'));
      } catch {
        toast(url);
      }
    },
  }, t('lobby.copyLink'));

  app.replaceChildren(el('div', { class: 'screen' },
    hero(),
    el('main', { class: 'cards' },
      el('section', { class: 'card' },
        el('h2', {}, t('lobby.title')),
        el('div', { class: 'row', style: 'justify-content:space-between' }, codeBox, copyBtn),
        el('p', { class: 'lead' }, t('lobby.lead')),
        settings,
        slotBox,
        status,
        el('div', { class: 'row', style: 'justify-content:space-between' },
          el('button', { class: 'btn', onclick: () => session.leave() }, t('lobby.leave')),
          startBtn),
      ),
      el('section', { class: 'card chat' }, el('h2', {}, t('lobby.chat')), chatLog, chatInput),
    ),
  ));

  return {
    render(lobby, seat) {
      const host = seat === lobby.hostSeat;
      codeBox.textContent = lobby.code;
      history.replaceState(null, '', `?room=${lobby.code}`);
      const info = MAP_LIST.find((m) => m.id === lobby.mapId)!;
      const fogBox = el('input', { type: 'checkbox', id: 'fog-online' });
      fogBox.checked = lobby.fog;
      fogBox.disabled = !host;
      const send = (patch: Partial<{ mapId: string; fog: boolean; players: number; rules: GameRules }>): void =>
        session.message({ t: 'setOptions', mapId: lobby.mapId, fog: lobby.fog, players: lobby.slots.length, rules: lobby.rules, ...patch });
      fogBox.addEventListener('change', () => send({ fog: fogBox.checked }));
      const mapSel = select(MAP_LIST.map((m) => [m.id, mapName(m.id, m.name)] as [string, string]), lobby.mapId, (v) => send({ mapId: v }), t('common.map'));
      const countSel = select(
        Array.from({ length: info.maxPlayers - info.minPlayers + 1 }, (_, i) => [`${info.minPlayers + i}`, t('common.seats', { n: info.minPlayers + i })] as [string, string]),
        `${lobby.slots.length}`, (v) => send({ players: Number(v) }), t('common.seatCount'));
      mapSel.disabled = !host;
      countSel.disabled = !host;
      settings.replaceChildren(
        el('div', { class: 'row' }, mapSel, countSel, el('label', { class: 'row', for: 'fog-online' }, fogBox, t('common.fog'))),
        rulesControls(lobby.rules, lobby.slots.length, (r) => send({ rules: r }), !host),
      );
      slotBox.replaceChildren(...lobby.slots.map((s) => {
        let label = s.kind === 'open' ? t('lobby.open') : s.name;
        if (s.kind !== 'open' && s.seat === seat) label = t('lobby.you', { name: label });
        if (s.kind === 'human' && !s.connected) label = t('lobby.disconnected', { name: label });
        if (lobby.rules.alliance === 'teams' && lobby.slots.length >= 3) label = `${label} · ${t('common.team', { team: s.seat < 2 ? 'A' : 'B' })}`;
        let control: HTMLElement = el('span', { class: 'muted' }, s.kind === 'human' ? t('common.human') : s.kind === 'ai' ? t('common.computer') : '');
        if (host && s.seat !== lobby.hostSeat) {
          const options: Array<[string, string]> = s.kind === 'human'
            ? [['human', t('lobby.humanOption', { name: s.name })], ['open', t('lobby.remove')], ...levels()]
            : [['open', t('lobby.openHuman')], ...levels()];
          const value = s.kind === 'ai' ? s.aiLevel : s.kind;
          control = select(options, value, (v) => {
            if (v === 'human') return;
            if (v === 'open') session.message({ t: 'setSlot', seat: s.seat, kind: 'open', aiLevel: 'normal' });
            else session.message({ t: 'setSlot', seat: s.seat, kind: 'ai', aiLevel: v as AiLevel });
          }, t('lobby.seat', { n: s.seat + 1 }));
        }
        return el('div', { class: 'slot' },
          el('span', { class: 'dot', style: `background:${factionColor(s.seat)}` }),
          el('span', { class: `name ${s.kind === 'open' ? 'muted' : ''}` }, label),
          control, el('span'));
      }));
      const open = lobby.slots.some((s) => s.kind === 'open');
      startBtn.disabled = !host || open;
      startBtn.classList.toggle('hidden', !host);
      status.textContent = host
        ? open ? t('lobby.waitOpen') : t('lobby.allReady')
        : t('lobby.waitHost');
    },
    chat(from, text) {
      chatLog.append(el('div', {}, el('b', {}, `${from}: `), text));
      chatLog.scrollTop = chatLog.scrollHeight;
    },
  };
}

// -------------------------------------------------------------------- game

function startGame(session: LocalSession | OnlineSession, opts: GameViewOptions): GameView {
  currentGame?.dispose();
  const view = new GameView(session, {
    ...opts,
    onExit: () => {
      // Online: the stored token stays, so the player can come back to the running game.
      currentGame?.dispose();
      currentGame = null;
      opts.onExit();
    },
  });
  currentGame = view;
  view.mount(app);
  return view;
}

// Offline render check used by the browser smoke test.
Object.assign(window as unknown as Record<string, unknown>, {
  __tacticalIslandAudioTest: renderSelfTest,
  __tacticalIslandRenderWav: renderTrackWavBase64,
});

// Audio may only start after a user gesture.
const unlockAudio = (): void => audio.unlock();
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);

// "?reset" forgets a stored online session.
if (new URLSearchParams(location.search).has('reset')) clearStoredSession();
/** Start: the human check splash first when the server asks for it, then the menu. */
async function boot(): Promise<void> {
  const config = await fetchHumanConfig();
  if (config.siteKey && !config.human) {
    const siteKey = config.siteKey;
    const splash = (): void => showHumanCheck(app, siteKey, hero(splash), () => showMenu());
    splash();
  } else {
    showMenu();
  }
}

void setLanguage(preferredLanguage()).catch(() => setLanguage('de')).finally(() => void boot());
