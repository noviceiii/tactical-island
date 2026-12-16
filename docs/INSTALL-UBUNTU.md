# Installation auf Ubuntu (nativ, ohne Docker)

Getestet mit Ubuntu 24.04 LTS, Apache 2.4. Das Skript `scripts/install-ubuntu.sh` richtet alles ein und kann für Updates erneut ausgeführt werden.

## Was das Skript macht

| Schritt | Ergebnis |
|---|---|
| Node.js | Installiert Node 26 LTS über NodeSource, falls kein Node ≥ 20 vorhanden ist |
| Build | Baut direkt im Repository, wenn es bereits im Zielordner liegt; sonst Kopie nach `TI_DIR` (Standard `/opt/tactical-island`). `npm ci`, `npm run build`, entfernt Dev-Abhängigkeiten |
| Benutzer | Systembenutzer `tactical` ohne Login-Shell |
| systemd | Service `tactical-island`, Node lauscht nur auf `127.0.0.1:3080` |
| Apache | Eigene Site `zz-tactical-island.conf` für HTTP und optional HTTPS: liefert den Client statisch aus, leitet `/ws` (WebSocket bzw. WSS, `mod_proxy_wstunnel`) und `/healthz` an Node weiter |
| Prüfung | Testet `/healthz` und die Startseite über Apache |

Bestehende Apache-Sites werden nicht verändert:

- Ist ein Port bereits per `Listen` geöffnet (z. B. in `ports.conf`), wird er nicht doppelt eingetragen.
- Nutzt eine andere Site denselben Port, bricht das Skript ab, ausser `TI_SERVER_NAME` ist gesetzt (namensbasierter VirtualHost daneben). Die Site heisst `zz-…` und wird zuletzt geladen, damit sie nie zum Standard-VirtualHost eines geteilten Ports wird.
- Vor dem Laden läuft `apache2ctl configtest`; Apache wird nur sanft neu geladen (`reload`). Bei einem Fehler wird die Änderung zurückgenommen. Eine Datenbank (MariaDB) wird nicht benötigt: Spielräume leben im Arbeitsspeicher des Node-Servers.

## Installation

```bash
git clone https://github.com/noviceiii/tactical-island.git ~/tactical-island
cd ~/tactical-island
sudo ./scripts/install-ubuntu.sh
```

Danach im Browser: `http://<server-ip>:8088/`

**Variante: Repository direkt im Zielordner**, z. B. unter `/var/www`. Das Skript baut dann dort als Besitzer des Ordners, `git pull` funktioniert wie gewohnt:

```bash
cd /var/www
git clone https://github.com/noviceiii/tactical-island.git tactical-island
cd tactical-island
sudo TI_DIR="$PWD" TI_HTTP_PORT=8090 TI_HTTPS_PORT=8443 ./scripts/install-ubuntu.sh
```

Ein anderer, nicht leerer Ordner wird nie überschrieben.

## Einstellungen

Als Umgebungsvariablen nach `sudo` angeben, z. B. `sudo TI_HTTP_PORT=9000 ./scripts/install-ubuntu.sh`.

| Variable | Standard | Bedeutung |
|---|---|---|
| `TI_BASE_PATH` | leer | Unterpfad unter einem bestehenden VirtualHost, z. B. `/games/tactical-island`; dann kein eigener VirtualHost und keine eigenen Ports (siehe unten) |
| `TI_HTTP_PORT` | `8088` | Apache-HTTP-Port für das Spiel |
| `TI_HTTPS_PORT` | leer | Zusätzlicher HTTPS-Port; der Client verbindet dort automatisch per `wss://` |
| `TI_SSL_CERT` / `TI_SSL_KEY` | leer | Zertifikat und Schlüssel; leer = selbstsigniertes Snakeoil-Zertifikat (Browser-Warnung) |
| `TI_SSL_CHAIN` | leer | Optionale Zwischenzertifikate |
| `TI_SERVER_NAME` | leer | `ServerName` für beide VirtualHosts, z. B. `spiel.example.org`; nötig, um einen Port mit bestehenden Sites zu teilen |
| `TI_NODE_PORT` | `3080` | Interner Port des Node-Servers (nur localhost) |
| `TI_DIR` | `/opt/tactical-island` | Installationsordner |
| `TI_USER` | `tactical` | Service-Benutzer |
| `TI_NODE_MAJOR` | `26` | Node-Hauptversion, falls Node installiert werden muss |
| `TI_DEPLOY_HOOK` | `0` | `1` richtet den GitHub-Webhook `deploy.php` ein (siehe unten) |
| `TI_DEPLOY_BRANCH` | aktueller Branch | Branch, dessen Pushes deployt werden |
| `TI_TURNSTILE_SITEKEY` / `TI_TURNSTILE_SECRET` | leer | Cloudflare-Turnstile-Keys; schalten das Captcha vor dem Start ein (siehe unten) |
| `TI_TURNSTILE` | leer | `off` schaltet ein eingerichtetes Captcha wieder aus |

Beim Update dieselben Variablen wieder angeben.

## Unterpfad unter bestehendem VirtualHost (z. B. Port 443)

Läuft auf dem Server schon eine Website auf Port 443 (mit Zertifikat), kann das Spiel als Unterpfad darin laufen, z. B. `https://example.org/games/tactical-island/`. Das Skript legt dann **keinen** eigenen VirtualHost und **keine** Ports an, sondern nur eine Include-Datei `/etc/apache2/tactical-island/include.conf` mit:

- Reverse Proxy für `…/ws` (WebSocket), `…/api` und `…/healthz` auf den Node-Server (localhost)
- `Alias` auf den gebauten Client (`dist/client`); Quellcode, `.git` usw. bleiben unerreichbar
- optional `…/deploy.php` (Webhook)

```bash
cd /pfad/zur/website/games
sudo git clone https://github.com/noviceiii/tactical-island.git
cd tactical-island
sudo TI_DIR="$PWD" TI_BASE_PATH=/games/tactical-island TI_SERVER_NAME=example.org ./scripts/install-ubuntu.sh
```

Danach **einmalig** im bestehenden `<VirtualHost *:443>` der Website diese Zeile ergänzen und Apache neu laden:

```apache
IncludeOptional /etc/apache2/tactical-island/include.conf
```

```bash
sudo apache2ctl configtest && sudo systemctl reload apache2
```

Ein erneuter Lauf des Skripts prüft dann Spiel, API und Webhook über HTTPS. Andere VirtualHosts und Installationen bleiben unverändert; aktiviert werden nur die Module `proxy`, `proxy_http`, `proxy_wstunnel`, `headers` und `alias`.

Hinweise:

- Liegt das Spiel unter dem DocumentRoot, gilt `Alias` vor `.htaccess`-Regeln des Ordners darüber. Globale `RewriteRule`s im VirtualHost, die alles auf ein CMS umleiten, müssen den Unterpfad ausnehmen.
- `TI_NODE_PORT` muss frei sein (Standard `3080`).
- Beim Captcha im Turnstile-Widget den Hostnamen der Website eintragen.

## Update

```bash
cd ~/tactical-island
git pull
sudo ./scripts/install-ubuntu.sh
```

Laufende Online-Partien gehen beim Neustart des Servers verloren.

## Captcha vor dem Start (Cloudflare Turnstile)

Optional zeigt das Spiel vor dem Menü einen Startbildschirm mit Cloudflare Turnstile. Der Server prüft das Ergebnis bei Cloudflare und setzt ein Sitzungs-Cookie (12 Stunden, HttpOnly). Ohne dieses Cookie lehnt er Verbindungen zum Online-Spiel ab.

1. Im Cloudflare-Dashboard unter **Turnstile** ein Widget anlegen. Den Hostnamen eintragen, unter dem das Spiel erreichbar ist; der Modus «Managed» ist ein guter Standard.
2. Site Key und Secret Key einmalig übergeben:

```bash
sudo TI_TURNSTILE_SITEKEY=<site-key> TI_TURNSTILE_SECRET=<secret-key> ./scripts/install-ubuntu.sh
```

Die Keys landen in `/etc/tactical-island/turnstile.env` (nur root und der Service-Benutzer können sie lesen) und bleiben bei späteren Updates erhalten. `TI_TURNSTILE=off` schaltet das Captcha wieder aus. Ohne Keys läuft das Spiel wie bisher ohne Captcha.

Der Node-Server liest die Keys aus den Umgebungsvariablen `TURNSTILE_SITEKEY` und `TURNSTILE_SECRET`, z. B. auch bei `docker run -e`.

## Automatisches Deployment (deploy.php)

Mit `TI_DEPLOY_HOOK=1` wird bei jedem Push auf den gewählten Branch automatisch aktualisiert. Voraussetzung: Apache führt PHP aus (mod_php oder php-fpm) und der Server ist für GitHub erreichbar.

| Teil | Aufgabe |
|---|---|
| `deploy.php` | Unter `/deploy.php` erreichbar. Prüft die GitHub-Signatur (HMAC SHA-256), Event `push` und Branch, schreibt dann nur eine Auftragsdatei. PHP führt keine Befehle aus und braucht kein sudo |
| `/etc/tactical-island/deploy.ini` | Secret, Branch, Pfad der Auftragsdatei (nur root und www-data lesbar, nicht im Repo) |
| `tactical-island-deploy.path` | systemd beobachtet die Auftragsdatei und startet `tactical-island-deploy.service` |
| `/etc/tactical-island/deploy.sh` | `git fetch` + `git merge --ff-only` als Besitzer des Checkouts, danach dieses Skript mit denselben Einstellungen |

Einrichtung bei GitHub: Repository → *Settings* → *Webhooks* → *Add webhook*

| Feld | Wert |
|---|---|
| Payload URL | `https://<öffentliche-adresse>/deploy.php` |
| Content type | `application/json` |
| Secret | Ausgabe von `sudo grep secret /etc/tactical-island/deploy.ini` |
| Events | *Just the push event* |

Deploy-Log: `journalctl -u tactical-island-deploy -f`. Manuell auslösen: `sudo systemctl start tactical-island-deploy`. Lokale Änderungen im Checkout verhindern das Deployment (`--ff-only`), statt sie zu überschreiben.

## Betrieb

| Zweck | Befehl |
|---|---|
| Status | `systemctl status tactical-island` |
| Log Node | `journalctl -u tactical-island -f` |
| Log Apache | `/var/log/apache2/tactical-island_error.log` |
| Neustart | `sudo systemctl restart tactical-island` |
| Entfernen | `sudo ./scripts/install-ubuntu.sh --uninstall` |

`--uninstall` entfernt Service, Webhook, Apache-Site und den Benutzer `tactical`. Bei einer Kopie wird der Inhalt von `TI_DIR` gelöscht, bei einem Repository im Zielordner nur `node_modules` und `dist`. Dieselben Variablen wie bei der Installation angeben. Node.js und Apache bleiben installiert.

## Fehlerbehebung

| Problem | Lösung |
|---|---|
| Seite nicht erreichbar | Firewall: `sudo ufw allow 8088/tcp` |
| Port belegt | Anderen Port mit `TI_HTTP_PORT`, `TI_HTTPS_PORT` bzw. `TI_NODE_PORT` wählen oder `TI_SERVER_NAME` setzen |
| Lobby verbindet nicht | `sudo apache2ctl -M \| grep wstunnel` muss `proxy_wstunnel_module` zeigen; Apache-Log prüfen |
| Bestehende Sites prüfen | `sudo apache2ctl -S` zeigt alle VirtualHosts mit Port und Datei |
