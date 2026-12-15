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
git clone -b feat/teddy-design https://github.com/noviceiii/tactical-island.git ~/tactical-island
cd ~/tactical-island
sudo ./scripts/install-ubuntu.sh
```

Danach im Browser: `http://<server-ip>:8088/`

**Variante: Repository direkt im Zielordner**, z. B. unter `/var/www`. Das Skript baut dann dort als Besitzer des Ordners, `git pull` funktioniert wie gewohnt:

```bash
cd /var/www
git clone -b feat/teddy-design https://github.com/noviceiii/tactical-island.git tactical-island
cd tactical-island
sudo TI_DIR="$PWD" TI_HTTP_PORT=8090 TI_HTTPS_PORT=8443 ./scripts/install-ubuntu.sh
```

Ein anderer, nicht leerer Ordner wird nie überschrieben.

## Einstellungen

Als Umgebungsvariablen nach `sudo` angeben, z. B. `sudo TI_HTTP_PORT=9000 ./scripts/install-ubuntu.sh`.

| Variable | Standard | Bedeutung |
|---|---|---|
| `TI_HTTP_PORT` | `8088` | Apache-HTTP-Port für das Spiel |
| `TI_HTTPS_PORT` | leer | Zusätzlicher HTTPS-Port; der Client verbindet dort automatisch per `wss://` |
| `TI_SSL_CERT` / `TI_SSL_KEY` | leer | Zertifikat und Schlüssel; leer = selbstsigniertes Snakeoil-Zertifikat (Browser-Warnung) |
| `TI_SSL_CHAIN` | leer | Optionale Zwischenzertifikate |
| `TI_SERVER_NAME` | leer | `ServerName` für beide VirtualHosts, z. B. `spiel.example.org`; nötig, um einen Port mit bestehenden Sites zu teilen |
| `TI_NODE_PORT` | `3080` | Interner Port des Node-Servers (nur localhost) |
| `TI_DIR` | `/opt/tactical-island` | Installationsordner |
| `TI_USER` | `tactical` | Service-Benutzer |
| `TI_NODE_MAJOR` | `26` | Node-Hauptversion, falls Node installiert werden muss |

Beim Update dieselben Variablen wieder angeben.

## Update

```bash
cd ~/tactical-island
git pull
sudo ./scripts/install-ubuntu.sh
```

Laufende Online-Partien gehen beim Neustart des Servers verloren.

## Betrieb

| Zweck | Befehl |
|---|---|
| Status | `systemctl status tactical-island` |
| Log Node | `journalctl -u tactical-island -f` |
| Log Apache | `/var/log/apache2/tactical-island_error.log` |
| Neustart | `sudo systemctl restart tactical-island` |
| Entfernen | `sudo ./scripts/install-ubuntu.sh --uninstall` |

`--uninstall` entfernt Service, Apache-Site und den Benutzer `tactical`. Bei einer Kopie wird der Inhalt von `TI_DIR` gelöscht, bei einem Repository im Zielordner nur `node_modules` und `dist`. Dieselben Variablen wie bei der Installation angeben. Node.js und Apache bleiben installiert.

## Fehlerbehebung

| Problem | Lösung |
|---|---|
| Seite nicht erreichbar | Firewall: `sudo ufw allow 8088/tcp` |
| Port belegt | Anderen Port mit `TI_HTTP_PORT`, `TI_HTTPS_PORT` bzw. `TI_NODE_PORT` wählen oder `TI_SERVER_NAME` setzen |
| Lobby verbindet nicht | `sudo apache2ctl -M \| grep wstunnel` muss `proxy_wstunnel_module` zeigen; Apache-Log prüfen |
| Bestehende Sites prüfen | `sudo apache2ctl -S` zeigt alle VirtualHosts mit Port und Datei |
