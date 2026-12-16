# Tactical Island – Anforderungen

Stand: 2026-12-15 · Status: umgesetzt in Version 0.1

## 1 Ziel

Rundenbasiertes Hex-Strategiespiel im Browser. Das Spielprinzip orientiert sich am **Genre** und an den **Mechaniken** von *Battle Isle* (Blue Byte, 1991). Alle Namen, Einheiten, Karten, Grafiken und Texte sind eigenständig; es werden keine Inhalte des Originals übernommen.

## 2 Recherche

| Element im Vorbild | Quelle | Übernahme in Tactical Island |
|---|---|---|
| Sechseckraster, Vogelperspektive | [Wikipedia][wp] | Hexkarte (axiale Koordinaten), Top-down |
| Getrennte Bewegungs- und Angriffsphase | [Wikipedia][wp], [A&S][as] | Jeder Zug hat zwei Phasen: *Bewegung* → *Angriff* |
| Gelände beeinflusst Kampfkraft | [Wikipedia][wp] | Deckungsbonus und Bewegungskosten je Gelände |
| Erfahrung steigert Kampfkraft | [Wikipedia][wp], [A&S][as] | 3 Veteranenstufen, je +10 % Angriff/Verteidigung |
| Reparatur angeschlagener Einheiten | [Wikipedia][wp], [A&S][as] | Heilung in eigenen Gebäuden zu Rundenbeginn |
| Land-, Luft-, Seeeinheiten (Erweiterung *Air-Land-Sea*) | [A&S][as] | 10 Einheiten in drei Domänen |
| Mausbedienung (Teil 2/3) | [A&S][as] | Maus/Touch primär, Tastaturkürzel ergänzend |
| Kritik: kleiner Kartenausschnitt, sperrige Steuerung | [A&S][as] | Vollbild-Canvas, Zoom, Pan, Minikarte, Hover-Infos |
| Kritik: kein Solo-Modus im Menü | [A&S][as] | Solo gegen KI direkt im Hauptmenü |
| Kritik an 3D-Wechsel (Andosia-Konflikt) | [A&S][as] | Klare 2D-Darstellung mit modernem Stil |

**Annahmen** (nicht aus den Quellen belegt, eigene Spieldesign-Entscheide): Energie als Ressource aus Gebäuden, Fabriken produzieren Einheiten, Hauptquartier-Eroberung als Siegbedingung, Sichtweite/Nebel des Krieges.

**Abweichung vom Vorbild:** Im Original ziehen beide Spieler gleichzeitig (einer bewegt, der andere greift an). Für 3–4 Spieler online ist das schwer verständlich; Tactical Island spielt deshalb reihum, behält aber die zwei getrennten Phasen pro Zug.

[wp]: https://de.wikipedia.org/wiki/Battle_Isle_(Computerspiel)
[as]: https://www.abenteuer-strategiespiele.de/evergreens/battle-isle-strategiespiel-evergreen/

## 3 Funktionale Anforderungen

### 3.1 Spielablauf
| ID | Anforderung |
|---|---|
| F-01 | 2–4 Fraktionen pro Partie; jeder Slot ist *Mensch* oder *KI* (mind. 1 Partie mit 1 Mensch + KI). |
| F-02 | Reihum-Züge. Jeder Zug: Phase **Bewegung** (Einheiten ziehen, Fabriken produzieren, Eroberung) → Phase **Angriff** (jede Einheit greift max. einmal an). |
| F-03 | Fernkampfeinheiten (Artillerie) dürfen nur angreifen, wenn sie in diesem Zug nicht bewegt wurden. |
| F-04 | Rundenbeginn: Energie-Einkommen je Gebäude; Reparatur (+2 TP) eigener Einheiten auf eigenen Gebäuden gegen Energie. |
| F-05 | Infanterie erobert neutrale/gegnerische Gebäude durch Beenden der Bewegung darauf (Eroberung beim nächsten eigenen Zugbeginn abgeschlossen, falls noch dort; Annahme: 1 Runde Besetzung). |
| F-06 | Sieg: letzte verbleibende Fraktion. Fraktion scheidet aus, wenn ihr Hauptquartier erobert wird oder sie weder Einheiten noch Fabriken besitzt. |
| F-07 | Nebel des Krieges: Gegnerische Einheiten nur in Sichtweite eigener Einheiten/Gebäude sichtbar. Der Server sendet jedem Spieler nur seine Sicht. |
| F-08 | Rundenlimit optional (Standard 60); danach gewinnt die Fraktion mit dem höchsten Punktestand. |
| F-09 | Aufgeben jederzeit möglich. |

### 3.2 Kampf
| ID | Anforderung |
|---|---|
| F-10 | Schaden = Basiswert(Angreifer→Zielklasse) × TP-Anteil × Veteranenbonus × (1 − Deckung) ± 10 % (seeded RNG, reproduzierbar). |
| F-11 | Gegenschlag, wenn das Ziel überlebt, angrenzt und den Angreifer bekämpfen kann (Fernkampf: kein Gegenschlag). |
| F-12 | Schadensprognose vor dem Angriff (min/max) im UI. |
| F-13 | Erfahrung: +1 pro Angriff mit Schaden, +2 pro Abschuss; Stufen bei 3/6/10 Punkten. |

### 3.3 Inhalte
- **10 Einheiten**: Ranger, Späher (Buggy), Lynx (leichter Panzer), Bastion (schwerer Panzer), Mörser (Artillerie), Flakwerfer, Libelle (Kampfhelikopter), Falke (Abfangjäger), Kutter (Patrouillenboot), Fregatte.
- **Gelände**: Ebene, Strasse, Wald, Hügel, Gebirge, Sumpf, Strand, Flachwasser, Tiefsee, Riff.
- **Gebäude**: Hauptquartier, Fabrik (Land), Werft (See), Flugfeld (Luft), Depot (Energie + Reparatur).
- **Karten**: 2 handgebaute Karten (2 und 4 Spieler) und ein Zufallsgenerator mit symmetrischen Inseln (2–4 Spieler, Seed). Bei 3 Spielern auf einer 4er-Karte wird die freie Startposition zum neutralen Depot.
- **Startarmee**: je 2 Ranger, 1 Späher, 1 Lynx; Startenergie 600.

### 3.4 Mehrspieler
| ID | Anforderung |
|---|---|
| F-20 | Lobby: Raum erstellen (6-stelliger Code), Slots konfigurieren (Mensch/KI-Stufe/offen), per Code beitreten. |
| F-21 | Server ist autoritativ: jede Aktion wird mit der Engine validiert; ungültige Aktionen werden abgelehnt. |
| F-22 | Wiederverbinden nach Verbindungsabbruch über Sitzungs-Token (localStorage). |
| F-23 | KI-Slots werden serverseitig ausgeführt. |
| F-24 | Offline-Modus im Browser (Solo gegen KI, Hotseat) ohne Server. |

### 3.5 KI
| ID | Anforderung |
|---|---|
| F-30 | Heuristische KI mit Stufen *Leicht/Normal/Schwer* (Zufallsanteil, Suchtiefe der Zielbewertung). |
| F-31 | Bewertet Angriffe (erwarteter Schaden minus Gegenschlag, Abschusswert), Eroberungen, Bedrohung, Produktion nach Budget und Gegnermix. |
| F-32 | KI nutzt nur die Sicht ihrer Fraktion (kein Schummeln durch Nebel). |
| F-33 | KI-Zug < 1 s auf Karten bis 40×30. |

### 3.6 Bedienung (Usability)
- Linksklick wählen/bewegen/angreifen, Rechtsklick/Esc abbrechen; Drag/WASD/Pfeile zum Schwenken; Mausrad/Pinch zum Zoomen.
- Bewegungsreichweite, Pfadvorschau, Angriffsziele und Schadensprognose sichtbar.
- Tastenkürzel: `Leertaste` Phase beenden, `N` nächste bereite Einheit, `M` Minikarte, `?` Hilfe.
- Infopanel zu Feld/Einheit, Ereignisprotokoll, Rundenanzeige, Energie.
- Minikarte, Animationen (Bewegung, Treffer, Schadenszahlen), Respekt vor `prefers-reduced-motion`.
- Farbpalette mit zusätzlichen Formen/Mustern pro Fraktion (farbfehlsichtig-tauglich).
- Responsives Layout (Desktop, Tablet).

## 4 Nicht-funktionale Anforderungen
| ID | Anforderung |
|---|---|
| N-01 | TypeScript (strict), reine deterministische Engine ohne DOM/Node-Abhängigkeit, von Client und Server genutzt. |
| N-02 | Automatisierte Tests (Vitest) für Engine, KI, Server-Protokoll; CI auf GitHub Actions (Typecheck, Tests, Build). |
| N-03 | Grafik prozedural (Canvas 2D), keine fremden Bild-Assets. Schriften Fredoka (OFL-1.1) und Special Elite (Apache-2.0) selbst gehostet via @fontsource, keine externen Requests. |
| N-04 | Ein Node-Prozess liefert Client und WebSocket aus; Docker-Image. |
| N-05 | Eingaben serverseitig validiert (Nachrichtengrösse, Typen, Rate-Limit). |
| N-06 | Flüssiges Schwenken/Zoomen (Ziel 60 fps; Rendering nur sichtbarer Felder, Sprite-Cache). Nicht gemessen. |

## 5 Bekannte KI-Entwicklungsfehler und Gegenmassnahmen
| Risiko | Massnahme |
|---|---|
| Unvollständiger Code / Platzhalter | Kein `TODO` im Hauptpfad; Build + Tests in CI |
| Erfundene APIs/Versionen | Versionen per `npm view` geprüft, Lockfile eingecheckt |
| Ungetestete Annahmen | Annahmen hier deklariert; Engine-Regeln mit Unit-Tests belegt |
| Nicht-Determinismus | Seeded RNG im Spielzustand, Replays reproduzierbar |
| Client-Vertrauen | Server validiert alles, sendet gefilterte Sicht |
| Urheberrecht | Eigene Namen, prozedurale Grafik, eigene Karten |

## 6 Verifikation
| Bereich | Nachweis |
|---|---|
| Regeln (Bewegung, Hinterhalt, Kampf, Gegenschlag, Fernkampf, Eroberung, Reparatur, Sieg, Rundenlimit, Nebel) | `test/engine.test.ts` |
| Karten spielbar (HQs per Land verbunden, Werften am Wasser), 25 Zufalls-Seeds × 2–4 Spieler | `test/engine.test.ts` |
| KI: legale Züge, < 1 s pro Aktion, schwer schlägt leicht | `test/ai.test.ts` |
| Server: Lobby, Validierung, gefilterte Sicht, KI-Automatik, Wiederverbinden, Aufräumen | `test/server.test.ts` |
| Browser: Menü, Klick-Bewegung, KI-Zug, Hilfe, Online-Raum mit 2 Spielern, Reload | `scripts/e2e.mjs` |

## 7 Erweiterungen v0.2
| Element | Umsetzung |
|---|---|
| Munition | Jede Kampfeinheit hat begrenzte Munition (4–9 Schuss); ein Angriff kostet 1 Schuss. Ohne Munition kein Angriff und kein Gegenschlag. |
| Treibstoff | Bewegung kostet Treibstoff gleich den Geländekosten; Reichweite ist durch den Restvorrat begrenzt. Flugzeuge verbrauchen zusätzlich 3–4 pro eigenem Zug und stürzen bei 0 ab. |
| Nachschub | Eigene Städte, Fabriken, Werften und Flugplätze füllen zu Zugbeginn auf; der **Versorger** füllt alle angrenzenden eigenen Einheiten auf. Warnsymbol ab ≤ 30 % Vorrat. |
| Transporter | **Fähre** (See, 2 Plätze, Infanterie/Rad/Kette), **Kranich** (Luft, 1 Platz, Infanterie/Rad). Einsteigen durch Bewegung auf den Transporter, Absetzen auf ein angrenzendes freies Feld. Geht der Transporter verloren, ist die Ladung verloren. Fremde Ladung bleibt im Nebel verborgen. |
| Einstellungen | *Spielmodus*: Zug um Zug nacheinander oder alle gleichzeitig; *Unendliche Munition*, *Unendlicher Treibstoff*; 2–4 Spieler (je nach Karte). Bei unendlichem Vorrat entfällt Nachschub, Versorger werden von der KI nicht gebaut. |
| Gleichzeitiger Modus | Alle Spieler planen parallel ihre Bewegungsphase, danach parallel die Angriffsphase; die Phase endet, wenn alle *fertig* sind. Aktionen werden in Eingangsreihenfolge ausgeführt. |
| Kampagne | „Die Lichter von Solmara“: 6 Missionen mit eigener Story, Briefing, Tipp, Rundenlimit und Regeln; Fortschritt im Browser gespeichert. |
| Musik | Zwei eigene Rock-Stücke („Brandung“ Menü, „Stahlflut“ Gefecht) mit Gitarren-Riffs und Lead-Hook, live per Web Audio synthetisiert; Effekte für Bewegung, Angriff, Treffer, Bau, Sieg. Lautstärke/stumm einstellbar. |
| Neue Karte | „Getrennte Ufer“: zwei Inseln ohne Landverbindung, Transporter nötig. |
| Allianzen | *Alle gegen alle* oder *2er-Teams (Co-op)*: Plätze 1+2 gegen 3+4 (ab 3 Spielern). Verbündete greifen sich nicht an, können durcheinander durchziehen, teilen Sicht und Versorger; Sieg, Rundenlimit-Wertung und Spielende gelten pro Team. |
| Flagge erobern (CTF) | Auf jedem Hauptquartier steht eine Flagge. Eine Landeinheit nimmt eine gegnerische Flagge auf, wenn sie auf ihr anhält, und gewinnt sie, wenn sie diese zum eigenen Hauptquartier bringt; der Besitzer der Flagge scheidet aus. Wird der Träger zerstört, kehrt die Flagge heim. Hauptquartiere sind in diesem Modus nicht eroberbar. |
| Sprachen | Deutsch, Schweizerdeutsch, Englisch, Französisch, Spanisch, Chinesisch (vereinfacht), Japanisch. Umschaltbar im Hauptmenü, Wahl wird gespeichert, sonst Browsersprache. |
| Soundtrack-Export | Beide Stücke lassen sich offline als WAV rendern (`renderTrackWavBase64`), z. B. für MP3-Dateien. |

**Sprachverwaltung**
- Ein Katalog pro Sprache in `src/client/i18n/`; `de.ts` definiert die Schlüssel. Fehlende oder überzählige Schlüssel sind Compilerfehler, ein Test prüft zusätzlich Platzhalter (`{name}`) und leere Texte.
- Nur Deutsch ist im Hauptbundle; jede andere Sprache wird als eigener Chunk (rund 17–21 kB) erst bei Auswahl geladen.
- Engine und Server senden Fehlercodes (`err.*`) statt Text; übersetzt wird nur im Client. Spieldaten (Einheiten, Gebäude, Gelände, Karten, Kampagnentexte) enthalten keine Anzeigetexte mehr.

**Annahmen v0.2**
- Gleichzeitiger Modus ist ein „simultanes Planen mit sofortiger Ausführung“, nicht verdeckte Befehle mit gleichzeitiger Auflösung. Begründung: einfacher verständlich, im Netz konsistent, gleiche Engine.
- Musik und Melodien sind vollständig selbst komponiert; es werden keine Samples oder fremden Melodien verwendet.
- Treibstoffverbrauch von Bodeneinheiten ist bewusst grosszügig (40–70), damit Nachschub erst in längeren Partien relevant wird.
- Teams sind fest nach Plätzen zugeteilt (1+2 gegen 3+4); bei 3 Spielern heisst das 2 gegen 1 (z. B. zwei Menschen gegen eine starke KI). Mit 2 Spielern gilt immer *alle gegen alle*.
- CTF: Eine fallengelassene Flagge kehrt sofort heim (kein Liegenbleiben auf dem Feld), damit keine unerreichbaren Flaggen auf Wasser entstehen.
- Übersetzungen sind von Claude erstellt und nicht von Muttersprachlern geprüft. Schweizerdeutsch folgt einer zürichdeutsch geprägten Schreibweise; eine Normschreibung gibt es nicht.
- KI: Die Vorsicht sinkt bei Überlegenheit und gegen Rundenende, die Armee ist auf 28 Einheiten begrenzt. Ohne diese Regeln blieben zwei KI-Armeen in Simulationen oft bis zum Rundenlimit in Lauerstellung.

| Bereich v0.2 | Nachweis |
|---|---|
| Munition, Treibstoff, Absturz, unendliche Vorräte, Nachschub, Transport, Ladungsverlust und -verbergen, gleichzeitiger Modus, KI-Fährverkehr, KI baut Versorger, Kampagne gültig | `test/features.test.ts` |
| Musik: Notation gültig, Takte vollständig | `test/music.test.ts` |
| Server: Regeln in Lobby, gleichzeitiger Modus online | `test/server.test.ts` |
| Teams: Zuteilung, keine Angriffe auf Verbündete, Durchziehen, geteilte Sicht, Teamsieg, KI-Teamspiel ohne Angriffe auf Verbündete; CTF: Flaggen, HQ nicht eroberbar, Aufnahme, Heimkehr, Sieg, KI holt Flaggen | `test/modes.test.ts` |
| Sprachkataloge vollständig, Platzhalter gleich, alle Einheiten/Karten/Missionen/Fehlercodes abgedeckt | `test/i18n.test.ts` |
| Browser: Musik hörbar und ohne Übersteuerung, Kampagnen-Briefing, gleichzeitige Partie, Teams + CTF, alle 7 Sprachen, Sprache bleibt nach Reload | `scripts/e2e.mjs` |

### 7.x Grafikstil «Plüsch-Kommando» (v0.3)
| ID | Anforderung |
|---|---|
| D-01 | Grundton Nachtviolett `#14101f` mit Sternsprenkeln; Akzente Raketenorange `#ff6b3d`, Mint `#49c6b6`, Honig `#f7b733`, Papier `#f3e6c8`. |
| D-02 | Hexfelder als Filzflicken mit Nahtstich, keine Gitterlinien; Strassen als genähtes Band. |
| D-03 | Einheiten als Abzeichen mit Bärenohren; Fraktionen zusätzlich über die Form des inneren Nahtrings unterscheidbar (Farbsehschwäche). |
| D-04 | Seitenpanel als Geheimakte: Reiter «AKTE nn-X», Büroklammer, Polaroid-Porträt, Stempel, Anzeigen für Stärke, Munition, Treibstoff, Erfahrung. |
| D-05 | Ereignisprotokoll als abgehörter Funk (Schreibmaschinenschrift), Minikarte als rundes Radar mit Sweep. |
| D-06 | Phasenwechsel-Button als Raketenknopf mit Warnstreifen-Ring; Rundenbanner als Funkspruch. |
| D-07 | Overlays: Reichweite Honig gestrichelt, Ziele mit Fadenkreuz, Pfad orange, Nebel schraffiert. |

### 7.y Erweiterungen v0.4
| ID | Anforderung | Nachweis |
|---|---|---|
| E-01 | Knopf «Nächstes Stück» im Menü und im Spiel | e2e |
| E-02 | Drei weitere eigene Rockstücke (Kupferkante, Leuchtfeuer, Sturmwarnung) | `test/music.test.ts`, e2e Pegel |
| E-03 | Start- und Gefechtsmusik in der Audio-Kachel wählbar, Wiedergabe «immer dasselbe Stück» oder «alle nacheinander», gespeichert | e2e |
| E-04 | Lehrgang: geführte Partie, erklärt Akte, Bewegen, alle Einheiten, alle Gebäude, Bauen, Angreifen, Zugende; praktische Schritte gehen beim Ausführen weiter; 7 Sprachen | `test/tutorial.test.ts`, e2e |
| E-05 | Aufgeben per 🏳-Knopf oder Taste G, immer mit Rückfrage | e2e |

### 7.z Captcha und Cheat (v0.5)
| ID | Anforderung | Nachweis |
|---|---|---|
| H-01 | Optionaler Startbildschirm mit Cloudflare Turnstile vor dem Menü, Texte in 7 Sprachen | e2e |
| H-02 | Token wird serverseitig bei Cloudflare geprüft (siteverify), danach signiertes HttpOnly-Cookie, 12 h | `test/human.test.ts`, e2e |
| H-03 | WebSocket-Zugang zum Online-Spiel nur mit gültigem Cookie | e2e |
| H-04 | Keys nur über Konfiguration, nie im Repo; ohne Keys kein Captcha | `test/human.test.ts` |
| C-01 | Cheat: Spielername «ironmike» (Gross-/Kleinschreibung egal) macht die eigenen Einheiten unzerstörbar; Munition, Treibstoff und Energie nehmen nicht ab. Serverseitig in der Engine, gilt nur für diesen Spieler | `test/cheat.test.ts` |

## 8 Ausserhalb des Umfangs
Accounts/Ranglisten, Persistenz über Serverneustarts, Karteneditor.
