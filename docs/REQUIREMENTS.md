# Tactical Island – Requirements

As of: 2026-12-16 · Status: implemented up to version 0.6

## 1 Goal

Turn-based hex strategy game in the browser. The gameplay follows the **genre** and the **mechanics** of *Battle Isle* (Blue Byte, 1991). All names, units, maps, graphics and texts are original; no content of the original is used.

## 2 Research

| Element of the model | Source | Use in Tactical Island |
|---|---|---|
| Hex grid, bird's-eye view | [Wikipedia][wp] | Hex map (axial coordinates), top-down |
| Separate movement and attack phases | [Wikipedia][wp], [A&S][as] | Every turn has two phases: *movement* → *attack* |
| Terrain affects combat strength | [Wikipedia][wp] | Cover bonus and movement cost per terrain |
| Experience increases combat strength | [Wikipedia][wp], [A&S][as] | 3 veteran levels, +10 % attack/defence each |
| Repair of damaged units | [Wikipedia][wp], [A&S][as] | Healing in own buildings at the start of the round |
| Land, air and sea units (expansion *Air-Land-Sea*) | [A&S][as] | 10 units in three domains |
| Mouse control (parts 2/3) | [A&S][as] | Mouse/touch first, keyboard shortcuts in addition |
| Criticism: small map section, awkward controls | [A&S][as] | Full-screen canvas, zoom, pan, minimap, hover info |
| Criticism: no solo mode in the menu | [A&S][as] | Solo against AI directly in the main menu |
| Criticism of the 3D switch (Andosia conflict) | [A&S][as] | Clear 2D presentation in a modern style |

**Assumptions** (not backed by the sources, own game design decisions): energy as a resource from buildings, factories produce units, capturing the headquarters as victory condition, sight range/fog of war.

**Deviation from the model:** In the original both players move at the same time (one moves while the other attacks). For 3–4 players online this is hard to follow, so Tactical Island plays in turns but keeps the two separate phases per turn.

[wp]: https://de.wikipedia.org/wiki/Battle_Isle_(Computerspiel)
[as]: https://www.abenteuer-strategiespiele.de/evergreens/battle-isle-strategiespiel-evergreen/

## 3 Functional requirements

### 3.1 Game flow
| ID | Requirement |
|---|---|
| F-01 | 2–4 factions per match; each slot is *human* or *AI* (at least one match with 1 human + AI). |
| F-02 | Turns in order. Each turn: phase **movement** (units move, factories produce, capturing) → phase **attack** (each unit attacks at most once). |
| F-03 | Ranged units (artillery) may only attack if they have not moved this turn. |
| F-04 | Start of round: energy income per building; repair (+2 HP) of own units on own buildings for energy. |
| F-05 | Infantry captures neutral/enemy buildings by ending its move on them (capture completes at the start of its next turn if still there; assumption: 1 round of occupation). |
| F-06 | Victory: last remaining faction. A faction is eliminated when its headquarters is captured or it has neither units nor factories. |
| F-07 | Fog of war: enemy units are only visible within sight of own units/buildings. The server sends each player only their own view. |
| F-08 | Optional round limit (default 60); afterwards the faction with the highest score wins. |
| F-09 | Resigning is possible at any time. |

### 3.2 Combat
| ID | Requirement |
|---|---|
| F-10 | Damage = base value (attacker→target class) × HP share × veteran bonus × (1 − cover) ± 10 % (seeded RNG, reproducible). |
| F-11 | Counterattack if the target survives, is adjacent and can fight the attacker (ranged: no counterattack). |
| F-12 | Damage forecast before the attack (min/max) in the UI. |
| F-13 | Experience: +1 per attack with damage, +2 per kill; levels at 3/6/10 points. |

### 3.3 Content
- **10 units**: Ranger, Scout (buggy), Lynx (light tank), Bastion (heavy tank), Mortar (artillery), Flak launcher, Dragonfly (attack helicopter), Falcon (interceptor), Cutter (patrol boat), Frigate.
- **Terrain**: plain, road, forest, hill, mountain, swamp, beach, shallow water, deep sea, reef.
- **Buildings**: headquarters, factory (land), shipyard (sea), airfield (air), depot (energy + repair).
- **Maps**: 2 hand-made maps (2 and 4 players) and a random generator with symmetric islands (2–4 players, seed). With 3 players on a 4-player map the free start position becomes a neutral depot.
- **Starting army**: 2 Rangers, 1 Scout, 1 Lynx each; starting energy 600.

### 3.4 Multiplayer
| ID | Requirement |
|---|---|
| F-20 | Lobby: create a room (6-character code), configure slots (human/AI level/open), join by code. |
| F-21 | The server is authoritative: every action is validated with the engine; invalid actions are rejected. |
| F-22 | Reconnect after a lost connection via session token (localStorage). |
| F-23 | AI slots run on the server. |
| F-24 | Offline mode in the browser (solo against AI, hotseat) without a server. |

### 3.5 AI
| ID | Requirement |
|---|---|
| F-30 | Heuristic AI with levels *Easy/Normal/Hard* (random share, search depth of target evaluation). |
| F-31 | Evaluates attacks (expected damage minus counterattack, kill value), captures, threats, production by budget and enemy mix. |
| F-32 | The AI only uses its faction's view (no cheating through fog). |
| F-33 | AI turn < 1 s on maps up to 40×30. |

### 3.6 Controls (usability)
- Left click select/move/attack, right click/Esc cancel; drag/WASD/arrows to pan; mouse wheel/pinch to zoom.
- Movement range, path preview, attack targets and damage forecast are visible.
- Shortcuts: `Space` end phase, `N` next ready unit, `M` minimap, `?` help.
- Info panel for tile/unit, event log, round display, energy.
- Minimap, animations (movement, hits, damage numbers), respects `prefers-reduced-motion`.
- Colour palette plus extra shapes/patterns per faction (suitable for colour vision deficiency).
- Responsive layout (desktop, tablet).

## 4 Non-functional requirements
| ID | Requirement |
|---|---|
| N-01 | TypeScript (strict), pure deterministic engine without DOM/Node dependency, used by client and server. |
| N-02 | Automated tests (Vitest) for engine, AI, server protocol; CI on GitHub Actions (typecheck, tests, build). |
| N-03 | Procedural graphics (Canvas 2D), no third-party image assets. Fonts Fredoka (OFL-1.1) and Special Elite (Apache-2.0) self-hosted via @fontsource, no external requests. |
| N-04 | One Node process serves the client and the WebSocket; Docker image. |
| N-05 | Input validated on the server (message size, types, rate limit). |
| N-06 | Smooth panning/zooming (target 60 fps; only visible tiles rendered, sprite cache). Not measured. |

## 5 Known AI development pitfalls and countermeasures
| Risk | Measure |
|---|---|
| Incomplete code / placeholders | No `TODO` in the main path; build + tests in CI |
| Invented APIs/versions | Versions checked with `npm view`, lockfile committed |
| Untested assumptions | Assumptions declared here; engine rules backed by unit tests |
| Non-determinism | Seeded RNG in the game state, replays reproducible |
| Trusting the client | The server validates everything and sends a filtered view |
| Copyright | Own names, procedural graphics, own maps |

## 6 Verification
| Area | Evidence |
|---|---|
| Rules (movement, ambush, combat, counterattack, ranged, capture, repair, victory, round limit, fog) | `test/engine.test.ts` |
| Maps playable (HQs connected by land, shipyards at the water), 25 random seeds × 2–4 players | `test/engine.test.ts` |
| AI: legal moves, < 1 s per action, hard beats easy | `test/ai.test.ts` |
| Server: lobby, validation, filtered view, AI automation, reconnect, cleanup | `test/server.test.ts` |
| Browser: menu, click movement, AI turn, help, online room with 2 players, reload | `scripts/e2e.mjs` |

## 7 Extensions v0.2
| Element | Implementation |
|---|---|
| Ammunition | Every combat unit has limited ammunition (4–9 rounds); an attack costs 1 round. Without ammunition no attack and no counterattack. |
| Fuel | Movement costs fuel equal to the terrain cost; range is limited by the remaining fuel. Aircraft also use 3–4 per own turn and crash at 0. |
| Supply | Own cities, factories, shipyards and airfields refill at the start of the turn; the **supply truck** refills all adjacent own units. Warning icon at ≤ 30 % left. |
| Transports | **Ferry** (sea, 2 slots, infantry/wheeled/tracked), **Crane** (air, 1 slot, infantry/wheeled). Board by moving onto the transport, unload onto an adjacent free tile. If the transport is lost, its cargo is lost. Enemy cargo stays hidden in the fog. |
| Settings | *Turn mode*: one after another or all at once; *infinite ammunition*, *infinite fuel*; 2–4 players (depending on the map). With infinite supplies there is no resupply, and the AI does not build supply trucks. |
| Simultaneous mode | All players plan their movement phase in parallel, then their attack phase in parallel; the phase ends when everyone is *done*. Actions are executed in the order they arrive. |
| Campaign | "The Lights of Solmara": 6 missions with their own story, briefing, tip, round limit and rules; progress saved in the browser. |
| Music | Two original rock tracks (menu and battle) with guitar riffs and a lead hook, synthesized live with Web Audio; effects for movement, attack, hit, build, victory. Volume/mute adjustable. |
| New map | "Divided Shores": two islands without a land connection, transports needed. |
| Alliances | *Free for all* or *teams of two (co-op)*: seats 1+2 against 3+4 (from 3 players). Allies do not attack each other, can move through each other, share sight and supply trucks; victory, round-limit scoring and game end count per team. |
| Capture the flag (CTF) | Every headquarters has a flag. A land unit picks up an enemy flag by stopping on it and wins it by bringing it to its own headquarters; the owner of the flag is eliminated. If the carrier is destroyed, the flag returns home. Headquarters cannot be captured in this mode. |
| Languages | German, Swiss German, English, French, Spanish, Chinese (simplified), Japanese. Switchable in the main menu, the choice is saved, otherwise the browser language is used. |
| Soundtrack export | The tracks can be rendered offline as WAV (`renderTrackWavBase64`), e.g. for MP3 files. |

**Language management**
- One catalogue per language in `src/client/i18n/`; `de.ts` defines the keys. Missing or extra keys are compiler errors; a test also checks placeholders (`{name}`) and empty texts.
- Only German is in the main bundle; every other language is a separate chunk (about 17–21 kB) loaded on selection.
- Engine and server send error codes (`err.*`) instead of text; translation happens only in the client. Game data (units, buildings, terrain, maps, campaign texts) contains no display texts.

**Assumptions v0.2**
- Simultaneous mode is "simultaneous planning with immediate execution", not hidden orders resolved at the same time. Reason: easier to understand, consistent over the network, same engine.
- Music and melodies are entirely original; no samples or third-party melodies are used.
- Fuel use of ground units is deliberately generous (40–70), so supply only matters in longer matches.
- Teams are fixed by seat (1+2 against 3+4); with 3 players this means 2 against 1 (e.g. two humans against a strong AI). With 2 players it is always *free for all*.
- CTF: a dropped flag returns home immediately (it does not stay on the tile), so no flags become unreachable on water.
- Translations were made by Claude and not checked by native speakers. Swiss German follows a Zurich-style spelling; there is no standard spelling.
- AI: caution decreases when superior and towards the end of the round limit; the army is capped at 28 units. Without these rules two AI armies often waited in position until the round limit in simulations.

| Area v0.2 | Evidence |
|---|---|
| Ammunition, fuel, crashing, infinite supplies, resupply, transport, cargo loss and hiding, simultaneous mode, AI ferrying, AI builds supply trucks, campaign valid | `test/features.test.ts` |
| Music: notation valid, bars complete | `test/music.test.ts` |
| Server: rules in the lobby, simultaneous mode online | `test/server.test.ts` |
| Teams: assignment, no attacks on allies, moving through, shared sight, team victory, AI team play without attacks on allies; CTF: flags, HQ not capturable, pickup, return, victory, AI fetches flags | `test/modes.test.ts` |
| Language catalogues complete, same placeholders, all units/maps/missions/error codes covered | `test/i18n.test.ts` |
| Browser: music audible and without clipping, campaign briefing, simultaneous match, teams + CTF, all 7 languages, language kept after reload | `scripts/e2e.mjs` |

### 7.x Art style "Plush Command" (v0.3)
| ID | Requirement |
|---|---|
| D-01 | Base colour night violet `#14101f` with star speckles; accents rocket orange `#ff6b3d`, mint `#49c6b6`, honey `#f7b733`, paper `#f3e6c8`. |
| D-02 | Hex tiles as felt patches with stitching, no grid lines; roads as a sewn band. |
| D-03 | Units as badges with teddy-bear ears; factions also distinguishable by the shape of the inner stitch ring (colour vision deficiency). |
| D-04 | Side panel as a secret dossier: tab "FILE nn-X", paper clip, Polaroid portrait, stamp, gauges for strength, ammunition, fuel, experience. |
| D-05 | Event log as intercepted radio (typewriter font), minimap as a round radar with sweep. |
| D-06 | End-phase button as a rocket button with a hazard-stripe ring; round banner as a radio message. |
| D-07 | Overlays: range honey dashed, targets with crosshairs, path orange, fog hatched. |

### 7.y Extensions v0.4
| ID | Requirement | Evidence |
|---|---|---|
| E-01 | "Next track" button in the menu and in game | e2e |
| E-02 | Three more original rock tracks | `test/music.test.ts`, e2e levels |
| E-03 | Start and battle music selectable in the audio tile, playback "always the same track" or "all in sequence", saved | e2e |
| E-04 | Tutorial: guided match explaining the dossier, moving, all units, all buildings, building, attacking, ending the turn; practical steps advance when performed; 7 languages | `test/tutorial.test.ts`, e2e |
| E-05 | Resign with the 🏳 button or key G, always with confirmation | e2e |

### 7.z Captcha and cheat (v0.5)
| ID | Requirement | Evidence |
|---|---|---|
| H-01 | Optional start screen with Cloudflare Turnstile before the menu, texts in 7 languages | e2e |
| H-02 | The token is verified on the server with Cloudflare (siteverify), then a signed HttpOnly cookie, 12 h | `test/human.test.ts`, e2e |
| H-03 | WebSocket access to online play only with a valid cookie | e2e |
| H-04 | Keys only via configuration, never in the repository; no keys means no captcha | `test/human.test.ts` |
| C-01 | Cheat: player name "ironmike" (case-insensitive) makes own units indestructible; ammunition, fuel and energy do not decrease. Applied in the engine on the server, only for this player | `test/cheat.test.ts` |
| I-01 | Installation as a sub path of an existing HTTPS virtual host (`TI_BASE_PATH`); client uses page-relative URLs | local Apache test, e2e |

### 7.w Link preview (v0.6)
| ID | Requirement | Evidence |
|---|---|---|
| P-01 | Open Graph and Twitter Card tags (title, description, image 1200 × 630, alt text) in the start page | `test/preview.test.ts` |
| P-02 | Preview image in the "Plush Command" style, original artwork, served with the client | `test/preview.test.ts` |
| P-03 | Absolute image and page URL written at install time from `TI_PUBLIC_URL` or `TI_SERVER_NAME` + `TI_BASE_PATH` | installer check |

### 7.v Panels (v0.6)
| ID | Requirement | Evidence |
|---|---|---|
| U-01 | Dossier and radio log can be minimized to their title bar and restored at any time, by button or key (`I`, `L`); state saved in the browser; 7 languages | e2e |

## 8 Out of scope
Accounts/leaderboards, persistence across server restarts, map editor.
