# Tactical Island

Turn-based hex strategy game in the browser for 1 to 4 players. Each seat is played by a human or by the computer, locally (solo/hotseat) or online.

The gameplay is inspired by the genre of classic island strategy games of the early 1990s (separate movement and attack phases, terrain, veterans, capturing buildings). Names, units, maps and graphics are original; all graphics are drawn procedurally at runtime. Art style "Plush Command": felt hex tiles, badge units with teddy-bear ears, a secret dossier, radar and a radio log. Fonts: Fredoka (OFL-1.1) and Special Elite (Apache-2.0), self-hosted.

![Game scene](docs/screenshots/game.png)

## Quick start

```bash
npm install
npm run build
npm start            # http://localhost:8080
```

Development with hot reload (client on :5173, server on :8080):

```bash
npm run dev
```

Docker:

```bash
docker build -t tactical-island .
docker run -p 8080:8080 tactical-island
```

Native Ubuntu server (systemd + Apache as reverse proxy): [docs/INSTALL-UBUNTU.md](docs/INSTALL-UBUNTU.md). It can also run under a sub path of an existing HTTPS website (`TI_BASE_PATH`).

## Playing

| Mode | How |
|---|---|
| Solo | Main menu → *Local game*, seat 1 human, the others computer |
| Hotseat | Several seats set to *Human*; with fog of war a hand-over screen appears between turns |
| Campaign | Main menu → *Campaign*: 6 missions "The Lights of Solmara" with briefings |
| Online | *Create room*, share the code or link, others join with *Join*; open seats can also be filled with AI |

A turn consists of a **movement phase** (move, build) and an **attack phase** (each unit attacks once). Rangers capture buildings if they are still on them at the start of their next turn. Losing the headquarters eliminates a player. The in-game help (`?`) explains controls and units.

**Settings** (local and in the online lobby): turn mode *one after another* or *all at once*, *free for all* or *teams of two (co-op)*, victory by *headquarters* or *capture the flag*, infinite ammunition, infinite fuel, 2–4 players. Music and effects can be adjusted in the menu and in game.

**Tutorial:** "Start tutorial" in the menu walks through units, buildings, building and attacking step by step in a real match.

**Music:** Five original rock tracks. In the audio tile you choose the start and battle music and whether one track repeats or all play in sequence; ⏭ skips to the next track.

**Panels:** The dossier and the radio log each have a button to minimize them to their title bar and restore them; keys `I` and `L` do the same. The choice is remembered.

**Version:** shown at the bottom right of the main menu and in the help dialog (taken from `package.json` at build time).

**Resign:** 🏳 button at the top right or key `G`, with confirmation.

**Captcha (optional):** With the environment variables `TURNSTILE_SITEKEY` and `TURNSTILE_SECRET` the game shows a Cloudflare Turnstile check before the start; the server only admits checked visitors to online play. See [docs/INSTALL-UBUNTU.md](docs/INSTALL-UBUNTU.md).

**Link preview:** The page carries Open Graph and Twitter Card tags with a preview image (`og-image.jpg`), so shared links show a picture on social media and in messengers.

**Languages:** German, Swiss German, English, French, Spanish, Chinese, Japanese (selector at the top right of the main menu). Texts live in `src/client/i18n/`; `de.ts` defines the keys and the compiler enforces completeness.

**Logistics:** Attacks use ammunition, movement uses fuel, aircraft also use fuel every turn. Own buildings and the supply truck refill. Ferry and crane carry ground troops across water.

## Architecture

| Path | Contents |
|---|---|
| `src/engine` | Pure, deterministic game logic (rules, maps, AI); no DOM or Node dependency |
| `src/shared` | WebSocket protocol with runtime validation |
| `src/server` | Node HTTP server + WebSocket (`/ws`), authoritative rooms, AI turns on the server |
| `src/client` | Vite client: canvas renderer, procedural sprites, UI, Web Audio music |
| `test` | Vitest: engine, AI, logistics/modes, music, server/protocol |
| `scripts/e2e.mjs` | Browser smoke test (Chrome/Playwright) |

The server validates every action with the same engine as the client and sends each player only their own view (fog of war). Randomness (damage spread) uses a seed in the game state, so matches are reproducible.

## Quality assurance

```bash
npm run typecheck
npm test
npm run build && npm run e2e   # needs Chrome (CHROME_PATH)
```

Requirements and research: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).
