# Tactical Island

Rundenbasiertes Hex-Strategiespiel im Browser für 1 bis 4 Spieler. Jeder Platz wird wahlweise von einem Menschen oder vom Computer gespielt, lokal (Solo/Hotseat) oder online.

Das Spielprinzip ist vom Genre klassischer Insel-Strategiespiele der frühen 1990er-Jahre inspiriert (getrennte Bewegungs- und Angriffsphase, Gelände, Veteranen, Eroberung). Namen, Einheiten, Karten und Grafik sind eigenständig; alle Grafiken werden zur Laufzeit prozedural gezeichnet. Grafikstil «Plüsch-Kommando»: Filz-Hexfelder, Abzeichen-Einheiten mit Bärenohren, Geheimakte, Radar und Funk-Log. Schriften: Fredoka (OFL-1.1) und Special Elite (Apache-2.0), selbst gehostet.

![Spielszene](docs/screenshots/spiel.png)

## Schnellstart

```bash
npm install
npm run build
npm start            # http://localhost:8080
```

Entwicklung mit Hot Reload (Client auf :5173, Server auf :8080):

```bash
npm run dev
```

Docker:

```bash
docker build -t tactical-island .
docker run -p 8080:8080 tactical-island
```

Ubuntu-Server nativ (systemd + Apache als Reverse Proxy): [docs/INSTALL-UBUNTU.md](docs/INSTALL-UBUNTU.md). Auch als Unterpfad einer bestehenden HTTPS-Website möglich (`TI_BASE_PATH`).

## Spielen

| Modus | Ablauf |
|---|---|
| Solo | Hauptmenü → *Lokales Spiel*, Platz 1 Mensch, übrige Computer |
| Hotseat | Mehrere Plätze auf *Mensch*; bei Nebel des Krieges erscheint zwischen den Zügen ein Übergabebildschirm |
| Kampagne | Hauptmenü → *Kampagne*: 6 Missionen „Die Lichter von Solmara“ mit Briefing |
| Online | *Raum erstellen*, Code oder Link teilen, Mitspieler treten mit *Beitreten* bei; offene Plätze können auch mit KI besetzt werden |

Ein Zug besteht aus **Bewegungsphase** (bewegen, bauen) und **Angriffsphase** (jede Einheit greift einmal an). Ranger erobern Gebäude, wenn sie bis zum nächsten eigenen Zug darauf stehen. Wer das Hauptquartier verliert, scheidet aus. Die Hilfe im Spiel (`?`) erklärt Steuerung und Einheiten.

**Einstellungen** (lokal und in der Online-Lobby): Spielmodus *nacheinander* oder *alle gleichzeitig*, *alle gegen alle* oder *2er-Teams (Co-op)*, Siegbedingung *Hauptquartier* oder *Flagge erobern*, unendliche Munition, unendlicher Treibstoff, 2–4 Spieler. Musik und Effekte sind im Menü und im Spiel regelbar.

**Lehrgang:** Im Menü führt «Lehrgang starten» in einer echten Partie Schritt für Schritt durch Einheiten, Gebäude, Bauen und Angreifen.

**Musik:** Fünf eigene Rockstücke. In der Audio-Kachel wählst du Start- und Gefechtsmusik und ob ein Stück wiederholt oder alle nacheinander gespielt werden; ⏭ springt zum nächsten Stück.

**Aufgeben:** 🏳-Knopf oben rechts oder Taste `G`, mit Rückfrage.

**Captcha (optional):** Mit den Umgebungsvariablen `TURNSTILE_SITEKEY` und `TURNSTILE_SECRET` zeigt das Spiel vor dem Start eine Prüfung mit Cloudflare Turnstile; der Server lässt nur geprüfte Besucher ins Online-Spiel. Siehe [docs/INSTALL-UBUNTU.md](docs/INSTALL-UBUNTU.md).

**Sprachen:** Deutsch, Schweizerdeutsch, English, Français, Español, 中文, 日本語 (Auswahl oben rechts im Hauptmenü). Texte liegen in `src/client/i18n/`; `de.ts` definiert die Schlüssel, der Compiler erzwingt Vollständigkeit.

**Logistik:** Angriffe verbrauchen Munition, Bewegung Treibstoff, Flugzeuge verbrauchen zusätzlich pro Zug. Eigene Gebäude und der Versorger füllen auf. Fähre und Kranich transportieren Bodentruppen über Wasser.

## Architektur

| Pfad | Inhalt |
|---|---|
| `src/engine` | Reine, deterministische Spiellogik (Regeln, Karten, KI); ohne DOM- oder Node-Abhängigkeit |
| `src/shared` | WebSocket-Protokoll mit Laufzeitvalidierung |
| `src/server` | Node-HTTP-Server + WebSocket (`/ws`), autoritative Räume, KI-Züge serverseitig |
| `src/client` | Vite-Client: Canvas-Renderer, prozedurale Sprites, UI, Web-Audio-Musik |
| `test` | Vitest: Engine, KI, Logistik/Modi, Musik, Server/Protokoll |
| `scripts/e2e.mjs` | Browser-Smoke-Test (Chrome/Playwright) |

Der Server validiert jede Aktion mit derselben Engine wie der Client und schickt jedem Spieler nur seine Sicht (Nebel des Krieges). Zufall (Schadensstreuung) läuft über einen Seed im Spielzustand; Partien sind reproduzierbar.

## Qualitätssicherung

```bash
npm run typecheck
npm test
npm run build && npm run e2e   # benötigt Chrome (CHROME_PATH)
```

Anforderungen und Recherche: [docs/ANFORDERUNGEN.md](docs/ANFORDERUNGEN.md).
