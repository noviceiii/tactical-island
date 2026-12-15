# Installation auf Ubuntu (nativ, ohne Docker)

Getestet mit Ubuntu 24.04 LTS, Apache 2.4. Das Skript `scripts/install-ubuntu.sh` richtet alles ein und kann für Updates erneut ausgeführt werden.

## Was das Skript macht

| Schritt | Ergebnis |
|---|---|
| Node.js | Installiert Node 26 LTS über NodeSource, falls kein Node ≥ 20 vorhanden ist |
| Build | Baut direkt im Repository, wenn es bereits im Zielordner liegt; sonst Kopie nach `TI_DIR` (Standard `/opt/tactical-island`). `npm ci`, `npm run build`, entfernt Dev-Abhängigkeiten |
| Benutzer | Systembenutzer `tactical` ohne Login-Shell |
| systemd | Service `tactical-island`, Node lauscht nur auf `127.0.0.1:3080` |
| Apache | Eigene Site `tactical-island.conf`: liefert den Client statisch aus, leitet `/ws` (WebSocket, `mod_proxy_wstunnel`) und `/healthz` an Node weiter |
| Prüfung | Testet `/healthz` und die Startseite über Apache |

Bestehende Apache-Sites werden nicht verändert. Standardmässig läuft das Spiel auf einem eigenen Port (8088), daher bleibt Port 80 unberührt. Ist die neue Konfiguration ungültig, nimmt das Skript sie zurück. Eine Datenbank (MariaDB) wird nicht benötigt: Spielräume leben im Arbeitsspeicher des Node-Servers.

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
sudo TI_DIR="$PWD" TI_HTTP_PORT=8090 ./scripts/install-ubuntu.sh
```

Ein anderer, nicht leerer Ordner wird nie überschrieben.

## Einstellungen

Als Umgebungsvariablen nach `sudo` angeben, z. B. `sudo TI_HTTP_PORT=9000 ./scripts/install-ubuntu.sh`.

| Variable | Standard | Bedeutung |
|---|---|---|
| `TI_HTTP_PORT` | `8088` | Apache-Port für das Spiel |
| `TI_SERVER_NAME` | leer | Hostname für einen eigenen VirtualHost auf Port 80 statt eigenem Port, z. B. `spiel.example.org` (DNS- oder hosts-Eintrag nötig) |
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
| Port belegt | Anderen Port mit `TI_HTTP_PORT` bzw. `TI_NODE_PORT` wählen |
| Lobby verbindet nicht | `sudo apache2ctl -M \| grep wstunnel` muss `proxy_wstunnel_module` zeigen; Apache-Log prüfen |
| HTTPS | Der Client verbindet automatisch per `wss://`, wenn die Seite über HTTPS läuft. Zertifikat in der Site ergänzen (z. B. `certbot --apache`) |
