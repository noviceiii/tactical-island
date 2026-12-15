// App shell: main menu, local game setup, online lobby and the game screen.

import { FACTION_NAMES } from '../engine/data.js';
import { CAMPAIGN_TITLE, MISSIONS, isUnlocked, type Mission } from '../engine/campaign.js';
import { MAP_LIST } from '../engine/maps.js';
import { DEFAULT_RULES, type AiLevel, type GameRules, type PlayerSetup } from '../engine/types.js';
import { audio, renderSelfTest, renderTrackWavBase64 } from './audio.js';
import type { LobbyInfo } from '../shared/protocol.js';
import { GameView, audioControls, type GameViewOptions } from './gameview.js';
import { LocalSession, OnlineSession, clearStoredSession, loadStoredSession } from './session.js';
import { factionColor, logoSvg } from './sprites.js';
import { el, select, toast } from './ui.js';

const app = document.getElementById('app')!;
const NAME_KEY = 'tactical-island.name';
const LEVELS: Array<[AiLevel, string]> = [['easy', 'KI leicht'], ['normal', 'KI normal'], ['hard', 'KI schwer']];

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
function rulesControls(rules: GameRules, onChange: (r: GameRules) => void, disabled = false): HTMLElement {
  const mode = select([['sequential', 'Zug um Zug: nacheinander'], ['simultaneous', 'Zug um Zug: alle gleichzeitig']], rules.turnMode,
    (v) => onChange({ ...rules, turnMode: v as GameRules['turnMode'] }), 'Spielmodus');
  const check = (label: string, key: 'infiniteAmmo' | 'infiniteFuel'): HTMLElement => {
    const box = el('input', { type: 'checkbox' });
    box.checked = rules[key];
    box.disabled = disabled;
    box.addEventListener('change', () => onChange({ ...rules, [key]: box.checked }));
    return el('label', { class: 'row' }, box, label);
  };
  mode.disabled = disabled;
  return el('div', { class: 'stack', style: 'gap:.4rem;margin:.4rem 0' },
    mode,
    el('div', { class: 'row' }, check('Unendliche Munition', 'infiniteAmmo'), check('Unendlicher Treibstoff', 'infiniteFuel')));
}

function playerName(): string {
  return localStorage.getItem(NAME_KEY) ?? '';
}

function hero(): HTMLElement {
  const h = el('header', { class: 'hero' });
  h.innerHTML = `${logoSvg()}<div><h1>Tactical Island</h1><p>Rundenbasierte Hex-Strategie · 1 bis 4 Spieler · Mensch oder KI</p></div>`;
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
    rulesHost.replaceChildren(rulesControls(rules, (r) => {
      rules = r;
      renderRules();
    }));
  };
  renderRules();
  const slots: LocalSlot[] = [
    { kind: 'human', level: 'normal', name: playerName() || 'Spieler 1' },
    { kind: 'ai', level: 'normal', name: '' },
  ];
  const slotBox = el('div', { class: 'slots' });
  const mapInfo = el('p', { class: 'muted', style: 'margin:.2rem 0 0;font-size:.85rem' });
  const countSel = select([['2', '2 Spieler'], ['3', '3 Spieler'], ['4', '4 Spieler']], '2', (v) => {
    const n = Number(v);
    while (slots.length < n) slots.push({ kind: 'ai', level: 'normal', name: '' });
    slots.length = n;
    const info = MAP_LIST.find((m) => m.id === mapId)!;
    if (n > info.maxPlayers) mapId = 'four-winds';
    renderMapSel();
    renderSlots();
  }, 'Anzahl Spieler');
  const mapSelHost = el('span');
  const renderMapSel = (): void => {
    const n = slots.length;
    const opts = MAP_LIST.filter((m) => n >= m.minPlayers && n <= m.maxPlayers).map((m) => [m.id, m.name] as [string, string]);
    mapSelHost.replaceChildren(select(opts, mapId, (v) => {
      mapId = v;
      renderMapSel();
    }, 'Karte'));
    mapInfo.textContent = MAP_LIST.find((m) => m.id === mapId)?.description ?? '';
  };
  const renderSlots = (): void => {
    slotBox.replaceChildren(...slots.map((s, i) => {
      const nameInput = el('input', { type: 'text', value: s.kind === 'human' ? s.name : '', placeholder: FACTION_NAMES[i] ?? '', 'aria-label': `Name Spieler ${i + 1}`, maxlength: '24' });
      nameInput.addEventListener('input', () => (s.name = nameInput.value));
      nameInput.disabled = s.kind === 'ai';
      return el('div', { class: 'slot' },
        el('span', { class: 'dot', style: `background:${factionColor(i)}` }),
        s.kind === 'human' ? nameInput : el('span', { class: 'name muted' }, `${FACTION_NAMES[i]} (Computer)`),
        select([['human', 'Mensch'], ['ai', 'Computer']], s.kind, (v) => {
          s.kind = v as 'human' | 'ai';
          if (s.kind === 'human' && !s.name) s.name = `Spieler ${i + 1}`;
          renderSlots();
        }, `Typ Spieler ${i + 1}`),
        s.kind === 'ai' ? select(LEVELS, s.level, (v) => (s.level = v as AiLevel), `Stärke Spieler ${i + 1}`) : el('span'),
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
      name: s.kind === 'human' ? (s.name.trim() || `Spieler ${i + 1}`) : `${FACTION_NAMES[i]} (KI)`,
      kind: s.kind,
      aiLevel: s.level,
    }));
    const firstHuman = players.find((p) => p.kind === 'human');
    if (firstHuman) localStorage.setItem(NAME_KEY, firstHuman.name);
    const session = new LocalSession({ mapId, players, fog, rules, seed: Math.floor(Math.random() * 2 ** 31) });
    startGame(session, { onExit: () => showMenu() });
    session.start();
  };

  const localCard = el('section', { class: 'card' },
    el('h2', {}, 'Lokales Spiel'),
    el('p', { class: 'lead' }, 'Solo gegen den Computer oder mehrere Menschen an einem Gerät (Hotseat).'),
    el('div', { class: 'row' }, countSel, mapSelHost),
    mapInfo,
    slotBox,
    rulesHost,
    el('div', { class: 'row', style: 'justify-content:space-between' },
      el('label', { class: 'row', for: 'fog-local' }, fogBox, 'Nebel des Krieges'),
      el('button', { class: 'btn primary', onclick: startLocal }, 'Spiel starten')),
  );

  // Online card.
  const nameInput = el('input', { type: 'text', value: playerName(), placeholder: 'Dein Name', 'aria-label': 'Dein Name', maxlength: '24' });
  const codeInput = el('input', { type: 'text', value: roomFromUrl, placeholder: 'Raumcode', 'aria-label': 'Raumcode', maxlength: '6', style: 'text-transform:uppercase;width:8rem' });
  const sizeSel = select([['2', '2 Plätze'], ['3', '3 Plätze'], ['4', '4 Plätze']], '2', () => undefined, 'Anzahl Plätze');
  const name = (): string => {
    const n = nameInput.value.trim() || 'Spieler';
    localStorage.setItem(NAME_KEY, n);
    return n;
  };
  const stored = loadStoredSession();
  const onlineCard = el('section', { class: 'card' },
    el('h2', {}, 'Online spielen'),
    el('p', { class: 'lead' }, 'Raum erstellen, Code teilen und freie Plätze mit Menschen oder KI besetzen.'),
    el('div', { class: 'stack' },
      nameInput,
      el('div', { class: 'row' }, sizeSel,
        el('button', { class: 'btn primary', onclick: () => goOnline(new OnlineSession({ t: 'create', name: name(), players: Number(sizeSel.value) })) }, 'Raum erstellen')),
      el('div', { class: 'row' }, codeInput,
        el('button', {
          class: 'btn',
          onclick: () => {
            const code = codeInput.value.trim().toUpperCase();
            if (code.length !== 6) {
              toast('Bitte einen 6-stelligen Raumcode eingeben.', 'error');
              return;
            }
            goOnline(new OnlineSession({ t: 'join', code, name: name() }));
          },
        }, 'Beitreten')),
      stored ? el('button', { class: 'btn', onclick: () => goOnline(new OnlineSession({ t: 'resume', code: stored.code, token: stored.token })) }, `Zurück in Raum ${stored.code}`) : null,
    ),
  );

  const done = campaignProgress();
  const campaignCard = el('section', { class: 'card' },
    el('h2', {}, `Kampagne: ${CAMPAIGN_TITLE}`),
    el('p', { class: 'lead' }, `Sechs Missionen im Archipel Solmara. ${done.size} von ${MISSIONS.length} abgeschlossen.`),
    el('div', { class: 'slots' }, ...MISSIONS.map((m, i) => {
      const unlocked = isUnlocked(i, done);
      const btn = el('button', { class: `btn small ${unlocked && !done.has(m.id) ? 'primary' : ''}`, onclick: () => startMission(m) },
        done.has(m.id) ? 'Wiederholen' : 'Starten');
      btn.disabled = !unlocked;
      return el('div', { class: 'slot', style: 'grid-template-columns:14px 1fr auto' },
        el('span', { class: 'dot', style: `background:${done.has(m.id) ? '#5fd68a' : unlocked ? '#f2b84b' : '#3a4a5e'}` }),
        el('span', { class: `name ${unlocked ? '' : 'muted'}` }, m.title), btn);
    })),
  );
  const audioCard = el('section', { class: 'card' },
    el('h2', {}, 'Audio'),
    el('p', { class: 'lead' }, 'Eigene Rock-Soundtracks „Brandung“ und „Stahlflut“, live im Browser synthetisiert.'),
    audioControls(),
  );

  const screen = el('div', { class: 'screen' },
    hero(),
    el('main', { class: 'cards' }, campaignCard, localCard, onlineCard, audioCard),
    el('p', { class: 'footer-note' }, 'Tipp: Im Spiel öffnet ', el('kbd', {}, '?'), ' die Hilfe. Alle Grafiken werden prozedural erzeugt.'),
  );
  app.replaceChildren(screen);
  audio.music('menu');
  if (roomFromUrl) codeInput.focus();
}

function startMission(m: Mission): void {
  const name = playerName() || 'Kommandantin';
  const players: PlayerSetup[] = [
    { name, kind: 'human', startEnergy: m.playerEnergy },
    ...m.opponents.map((o) => ({ name: o.name, kind: 'ai' as const, aiLevel: o.aiLevel, startEnergy: o.startEnergy })),
  ];
  const session = new LocalSession({ mapId: m.mapId, players, fog: m.fog, rules: { ...DEFAULT_RULES, ...m.rules }, seed: m.seed, turnLimit: m.turnLimit });
  const index = MISSIONS.indexOf(m);
  startGame(session, {
    onExit: () => showMenu(),
    intro: { title: m.title, text: m.briefing, tip: m.tip },
    onGameOver: (won) => {
      if (!won) return { label: 'Mission wiederholen', run: () => startMission(m) };
      completeMission(m.id);
      toast(m.victory);
      const next = MISSIONS[index + 1];
      return next ? { label: 'Nächste Mission', run: () => startMission(next) } : null;
    },
  });
  session.start();
}

// ------------------------------------------------------------------ online

function goOnline(session: OnlineSession): void {
  let lobbyScreen: { render: (l: LobbyInfo, seat: number) => void; chat: (from: string, text: string) => void } | null = null;
  let inGame = false;
  session.onError = (m) => toast(m, 'error');
  session.onLeft = () => {
    history.replaceState(null, '', location.pathname);
    showMenu();
  };
  session.onConnection = (ok) => {
    if (!ok) toast('Verbindung unterbrochen – verbinde neu …', 'error');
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
  app.replaceChildren(el('div', { class: 'screen' }, hero(), el('p', { class: 'muted', style: 'text-align:center' }, 'Verbinde mit dem Server …')));
}

function buildLobby(session: OnlineSession): { render: (l: LobbyInfo, seat: number) => void; chat: (from: string, text: string) => void } {
  const slotBox = el('div', { class: 'slots' });
  const settings = el('div', { class: 'stack', style: 'gap:.3rem' });
  const codeBox = el('div', { class: 'code' });
  const startBtn = el('button', { class: 'btn primary', onclick: () => session.message({ t: 'start' }) }, 'Spiel starten');
  const chatLog = el('div', { class: 'chat-log', 'aria-live': 'polite' });
  const chatInput = el('input', { type: 'text', placeholder: 'Nachricht …', maxlength: '200', 'aria-label': 'Chatnachricht' });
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
        toast('Einladungslink kopiert.');
      } catch {
        toast(url);
      }
    },
  }, 'Link kopieren');

  app.replaceChildren(el('div', { class: 'screen' },
    hero(),
    el('main', { class: 'cards' },
      el('section', { class: 'card' },
        el('h2', {}, 'Lobby'),
        el('div', { class: 'row', style: 'justify-content:space-between' }, codeBox, copyBtn),
        el('p', { class: 'lead' }, 'Teile den Code. Freie Plätze können Mitspieler über „Beitreten“ belegen.'),
        settings,
        slotBox,
        status,
        el('div', { class: 'row', style: 'justify-content:space-between' },
          el('button', { class: 'btn', onclick: () => session.leave() }, 'Verlassen'),
          startBtn),
      ),
      el('section', { class: 'card chat' }, el('h2', {}, 'Chat'), chatLog, chatInput),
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
      const mapSel = select(MAP_LIST.map((m) => [m.id, m.name] as [string, string]), lobby.mapId, (v) => send({ mapId: v }), 'Karte');
      const countSel = select(
        Array.from({ length: info.maxPlayers - info.minPlayers + 1 }, (_, i) => [`${info.minPlayers + i}`, `${info.minPlayers + i} Plätze`] as [string, string]),
        `${lobby.slots.length}`, (v) => send({ players: Number(v) }), 'Anzahl Plätze');
      mapSel.disabled = !host;
      countSel.disabled = !host;
      settings.replaceChildren(
        el('div', { class: 'row' }, mapSel, countSel, el('label', { class: 'row', for: 'fog-online' }, fogBox, 'Nebel des Krieges')),
        rulesControls(lobby.rules, (r) => send({ rules: r }), !host),
      );
      slotBox.replaceChildren(...lobby.slots.map((s) => {
        const label = s.kind === 'open' ? 'Frei – wartet auf Mitspieler' : s.name + (s.seat === seat ? ' (du)' : '') + (s.kind === 'human' && !s.connected ? ' · getrennt' : '');
        let control: HTMLElement = el('span', { class: 'muted' }, s.kind === 'human' ? 'Mensch' : s.kind === 'ai' ? 'Computer' : '');
        if (host && s.seat !== lobby.hostSeat) {
          const options: Array<[string, string]> = s.kind === 'human'
            ? [['human', `${s.name} (Mensch)`], ['open', 'Entfernen (offen)'], ...LEVELS]
            : [['open', 'Offen (Mensch)'], ...LEVELS];
          const value = s.kind === 'ai' ? s.aiLevel : s.kind;
          control = select(options, value, (v) => {
            if (v === 'human') return;
            if (v === 'open') session.message({ t: 'setSlot', seat: s.seat, kind: 'open', aiLevel: 'normal' });
            else session.message({ t: 'setSlot', seat: s.seat, kind: 'ai', aiLevel: v as AiLevel });
          }, `Platz ${s.seat + 1}`);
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
        ? open ? 'Warte, bis alle offenen Plätze besetzt sind (oder setze sie auf KI).' : 'Alles bereit.'
        : 'Warte auf den Gastgeber …';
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
showMenu();
