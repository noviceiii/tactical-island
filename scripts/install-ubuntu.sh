#!/usr/bin/env bash
# Native installation of Tactical Island on Ubuntu (no Docker):
#   - Node.js LTS (NodeSource) if no Node >= 20 is present
#   - build in $TI_DIR (in place if the checkout already is $TI_DIR, else copied there)
#   - systemd service for the Node/WebSocket server (bound to 127.0.0.1)
#   - Apache vhost: serves the static client, proxies /ws (WebSocket) and /healthz
# Existing Apache sites are never modified; the script only adds its own site file.
#
# Usage (from a checkout of the repository):
#   sudo ./scripts/install-ubuntu.sh               # install or update
#   sudo ./scripts/install-ubuntu.sh --uninstall   # remove service, site and build output
#
# Settings (environment variables):
#   TI_DIR          install directory              (default /opt/tactical-island)
#   TI_USER         service user                   (default tactical)
#   TI_NODE_PORT    internal Node port, localhost  (default 3080)
#   TI_HTTP_PORT    Apache port for the game       (default 8088; ignored if TI_SERVER_NAME is set)
#   TI_SERVER_NAME  host name for a name-based vhost on port 80, e.g. game.example.org
#   TI_NODE_MAJOR   Node major version to install  (default 26, current LTS)

set -euo pipefail

TI_DIR="${TI_DIR:-/opt/tactical-island}"
TI_USER="${TI_USER:-tactical}"
TI_NODE_PORT="${TI_NODE_PORT:-3080}"
TI_HTTP_PORT="${TI_HTTP_PORT:-8088}"
TI_SERVER_NAME="${TI_SERVER_NAME:-}"
TI_NODE_MAJOR="${TI_NODE_MAJOR:-26}"

SERVICE=tactical-island
SITE_FILE="/etc/apache2/sites-available/${SERVICE}.conf"
UNIT_FILE="/etc/systemd/system/${SERVICE}.service"
TI_DIR="${TI_DIR%/}"
APP_DIR="$TI_DIR"
CACHE_DIR="/var/cache/$SERVICE"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# In-place mode: the repository was cloned directly into TI_DIR.
IN_PLACE=false
[[ -d "$TI_DIR" && "$(realpath "$SRC_DIR")" == "$(realpath "$TI_DIR")" ]] && IN_PLACE=true

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mFehler:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Bitte mit sudo ausführen."
command -v apt-get >/dev/null || die "Nur für Ubuntu/Debian (apt) gedacht."

# ---------------------------------------------------------------- uninstall
if [[ "${1:-}" == "--uninstall" ]]; then
  log "Entferne Tactical Island"
  systemctl disable --now "$SERVICE" 2>/dev/null || true
  rm -f "$UNIT_FILE"
  systemctl daemon-reload
  if [[ -f "$SITE_FILE" ]]; then
    a2dissite -q "${SERVICE}" || true
    rm -f "$SITE_FILE"
    apache2ctl configtest && systemctl reload apache2
  fi
  if $IN_PLACE; then
    rm -rf "$TI_DIR/node_modules" "$TI_DIR/dist"
    log "Build-Ausgabe entfernt, Quellcode in $TI_DIR bleibt."
  elif [[ -f "$TI_DIR/.tactical-island-install" ]]; then
    find "$TI_DIR" -mindepth 1 -delete
    log "Inhalt von $TI_DIR entfernt, der Ordner selbst bleibt."
  fi
  rm -rf "$CACHE_DIR"
  id "$TI_USER" >/dev/null 2>&1 && userdel "$TI_USER" || true
  log "Fertig. Node.js und Apache bleiben installiert."
  exit 0
fi

[[ -f "$SRC_DIR/package.json" && -d "$SRC_DIR/src/server" ]] \
  || die "Skript muss aus dem Repository heraus laufen (scripts/install-ubuntu.sh)."
[[ "$TI_NODE_PORT" =~ ^[0-9]+$ && "$TI_HTTP_PORT" =~ ^[0-9]+$ ]] || die "Ports müssen Zahlen sein."

# ---------------------------------------------------------------- packages
log "Pakete prüfen (curl, rsync, apache2)"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl gnupg rsync iproute2 apache2 >/dev/null

node_major() { command -v node >/dev/null && node -p 'process.versions.node.split(".")[0]' || echo 0; }
if (( $(node_major) < 20 )); then
  log "Node.js ${TI_NODE_MAJOR}.x installieren (NodeSource)"
  curl -fsSL "https://deb.nodesource.com/setup_${TI_NODE_MAJOR}.x" | bash - >/dev/null
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs >/dev/null
fi
NODE_BIN="$(command -v node)"
log "Node $("$NODE_BIN" -v) unter $NODE_BIN"

# ---------------------------------------------------------------- port checks
port_busy() { ss -ltnH "( sport = :$1 )" | grep -q .; }
if port_busy "$TI_NODE_PORT" && ! systemctl is-active --quiet "$SERVICE"; then
  die "Port $TI_NODE_PORT ist belegt. Anderen Port wählen: sudo TI_NODE_PORT=... $0"
fi

# ---------------------------------------------------------------- user + files
if ! id "$TI_USER" >/dev/null 2>&1; then
  log "Systembenutzer $TI_USER anlegen"
  useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$TI_USER"
fi

if $IN_PLACE; then
  # Build as the owner of the checkout, so git pull keeps working.
  BUILD_USER="$(stat -c %U "$TI_DIR")"
  log "Baue direkt im Repository $TI_DIR (als $BUILD_USER)"
else
  BUILD_USER="$TI_USER"
  if [[ -d "$TI_DIR" && -n "$(ls -A "$TI_DIR")" && ! -f "$TI_DIR/.tactical-island-install" ]]; then
    die "$TI_DIR ist nicht leer. Repository direkt dorthin klonen oder leeren Ordner angeben."
  fi
  install -d -m 755 "$TI_DIR"
  log "Quellcode nach $TI_DIR kopieren"
  rsync -a --delete \
    --exclude .git --exclude node_modules --exclude dist \
    "$SRC_DIR/" "$TI_DIR/"
  touch "$TI_DIR/.tactical-island-install"
  chown -R "$TI_USER:$TI_USER" "$TI_DIR"
fi
install -d -m 755 -o "$BUILD_USER" "$CACHE_DIR"

log "Abhängigkeiten installieren und bauen (dauert 1–2 Minuten)"
runuser -u "$BUILD_USER" -- env HOME="$CACHE_DIR" npm_config_cache="$CACHE_DIR/npm" bash -c "
  set -e
  cd '$APP_DIR'
  npm ci --no-audit --no-fund --loglevel=error
  npm run build --silent
  npm prune --omit=dev --no-audit --no-fund --loglevel=error
" || die "npm-Installation oder Build fehlgeschlagen (siehe Meldungen oben)."
[[ -f "$APP_DIR/dist/client/index.html" && -f "$APP_DIR/dist/server/server/main.js" ]] \
  || die "Build unvollständig."
chmod -R a+rX "$APP_DIR/dist" "$APP_DIR/node_modules"

# ---------------------------------------------------------------- systemd
log "systemd-Service $SERVICE einrichten"
cat >"$UNIT_FILE" <<EOF
[Unit]
Description=Tactical Island game server (HTTP + WebSocket)
After=network.target

[Service]
Type=simple
User=$TI_USER
Group=$TI_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=$TI_NODE_PORT
Environment=STATIC_DIR=$APP_DIR/dist/client
ExecStart=$NODE_BIN dist/server/server/main.js
Restart=on-failure
RestartSec=3
# Hardening: the server writes nothing to disk
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"

for _ in $(seq 1 20); do
  curl -fsS "http://127.0.0.1:$TI_NODE_PORT/healthz" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS "http://127.0.0.1:$TI_NODE_PORT/healthz" >/dev/null \
  || die "Node-Server antwortet nicht. Log: journalctl -u $SERVICE -n 50"

# ---------------------------------------------------------------- apache
log "Apache-Module aktivieren (proxy, proxy_http, proxy_wstunnel, headers)"
a2enmod -q proxy proxy_http proxy_wstunnel headers >/dev/null

if [[ -n "$TI_SERVER_NAME" ]]; then
  LISTEN_LINE=""
  VHOST_ADDR="*:80"
  NAME_LINE="ServerName $TI_SERVER_NAME"
  URL="http://$TI_SERVER_NAME/"
else
  # Own port, so the default site and all existing vhosts stay untouched.
  if grep -RqsE "^\s*Listen\s+([0-9.:*]*:)?$TI_HTTP_PORT\s*$" /etc/apache2 --exclude="${SERVICE}.conf"; then
    die "Apache nutzt Port $TI_HTTP_PORT bereits. Anderen Port wählen: sudo TI_HTTP_PORT=... $0"
  fi
  if port_busy "$TI_HTTP_PORT" && ! grep -qs "Listen $TI_HTTP_PORT" "$SITE_FILE"; then
    die "Port $TI_HTTP_PORT ist belegt. Anderen Port wählen: sudo TI_HTTP_PORT=... $0"
  fi
  LISTEN_LINE="Listen $TI_HTTP_PORT"
  VHOST_ADDR="*:$TI_HTTP_PORT"
  NAME_LINE=""
  URL="http://$(hostname -I | awk '{print $1}'):$TI_HTTP_PORT/"
fi

SITE_BACKUP=""
if [[ -f "$SITE_FILE" ]]; then
  SITE_BACKUP="$(mktemp)"
  cp "$SITE_FILE" "$SITE_BACKUP"
fi

log "Apache-Site $SITE_FILE schreiben"
cat >"$SITE_FILE" <<EOF
# Tactical Island, generated by scripts/install-ubuntu.sh
$LISTEN_LINE
<VirtualHost $VHOST_ADDR>
    $NAME_LINE
    DocumentRoot $APP_DIR/dist/client

    <Directory $APP_DIR/dist/client>
        Options -Indexes +FollowSymLinks
        AllowOverride None
        Require all granted
        FallbackResource /index.html
    </Directory>

    # WebSocket game endpoint and health check go to the Node server
    ProxyPreserveHost On
    ProxyRequests Off
    ProxyPass        /ws      ws://127.0.0.1:$TI_NODE_PORT/ws
    ProxyPassReverse /ws      ws://127.0.0.1:$TI_NODE_PORT/ws
    ProxyPass        /healthz http://127.0.0.1:$TI_NODE_PORT/healthz
    ProxyPassReverse /healthz http://127.0.0.1:$TI_NODE_PORT/healthz
    ProxyTimeout 3600

    Header always set X-Content-Type-Options "nosniff"
    <LocationMatch "^/assets/">
        Header set Cache-Control "public, max-age=31536000, immutable"
    </LocationMatch>
    <Files "index.html">
        Header set Cache-Control "no-cache"
    </Files>

    ErrorLog \${APACHE_LOG_DIR}/${SERVICE}_error.log
    CustomLog \${APACHE_LOG_DIR}/${SERVICE}_access.log combined
</VirtualHost>
EOF

a2ensite -q "$SERVICE" >/dev/null
if ! apache2ctl configtest 2>/tmp/ti-configtest.log; then
  cat /tmp/ti-configtest.log >&2
  if [[ -n "$SITE_BACKUP" ]]; then
    cp "$SITE_BACKUP" "$SITE_FILE"
  else
    a2dissite -q "$SERVICE" >/dev/null || true
    rm -f "$SITE_FILE"
  fi
  die "Apache-Konfiguration ungültig, Änderung zurückgenommen. Bestehende Sites sind unverändert."
fi
[[ -n "$SITE_BACKUP" ]] && rm -f "$SITE_BACKUP"
# A new Listen directive needs a restart; otherwise a graceful reload is enough.
if [[ -n "$LISTEN_LINE" ]] && ! port_busy "$TI_HTTP_PORT"; then
  systemctl restart apache2
else
  systemctl reload apache2
fi

# ---------------------------------------------------------------- verify
CHECK_HOST=127.0.0.1
CHECK_PORT="$TI_HTTP_PORT"
HOST_HDR=()
if [[ -n "$TI_SERVER_NAME" ]]; then CHECK_PORT=80; HOST_HDR=(-H "Host: $TI_SERVER_NAME"); fi
sleep 1
curl -fsS "${HOST_HDR[@]}" "http://$CHECK_HOST:$CHECK_PORT/healthz" >/dev/null \
  || die "Apache leitet /healthz nicht weiter. Log: /var/log/apache2/${SERVICE}_error.log"
curl -fsS "${HOST_HDR[@]}" "http://$CHECK_HOST:$CHECK_PORT/" | grep -qi '<html' \
  || die "Apache liefert den Client nicht aus."

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  printf '\nHinweis: ufw ist aktiv. Port freigeben mit: sudo ufw allow %s/tcp\n' "${CHECK_PORT}"
fi

log "Tactical Island läuft: $URL"
echo "    Status:  systemctl status $SERVICE"
echo "    Log:     journalctl -u $SERVICE -f"
VARS=""
[[ "$TI_DIR" != /opt/tactical-island ]] && VARS+="TI_DIR=$TI_DIR "
[[ "$TI_HTTP_PORT" != 8088 ]] && VARS+="TI_HTTP_PORT=$TI_HTTP_PORT "
[[ "$TI_NODE_PORT" != 3080 ]] && VARS+="TI_NODE_PORT=$TI_NODE_PORT "
[[ -n "$TI_SERVER_NAME" ]] && VARS+="TI_SERVER_NAME=$TI_SERVER_NAME "
echo "    Update:  git pull && sudo ${VARS}./scripts/install-ubuntu.sh"
