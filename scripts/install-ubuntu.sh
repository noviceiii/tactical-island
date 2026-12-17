#!/usr/bin/env bash
# Native installation of Tactical Island on Ubuntu (no Docker):
#   - Node.js LTS (NodeSource) if no Node >= 20 is present
#   - build in $TI_DIR (in place if the checkout already is $TI_DIR, else copied there)
#   - systemd service for the Node/WebSocket server (bound to 127.0.0.1)
#   - Apache vhost: serves the static client, proxies /ws (WebSocket), /api and /healthz
#   - or, with TI_BASE_PATH, an include file for an existing vhost (sub path such as
#     https://example.org/games/tactical-island/, no own vhost and no extra ports)
# Existing Apache sites are never modified; the script only adds its own files.
#
# Usage (from a checkout of the repository):
#   sudo ./scripts/install-ubuntu.sh               # install or update
#   sudo ./scripts/install-ubuntu.sh --uninstall   # remove service, site and build output
#
# Settings (environment variables):
#   TI_DIR          install directory              (default /opt/tactical-island)
#   TI_USER         service user                   (default tactical)
#   TI_NODE_PORT    internal Node port, localhost  (default 3080)
#   TI_HTTP_PORT    Apache HTTP port for the game  (default 8088)
#   TI_HTTPS_PORT   Apache HTTPS port              (optional; enables a TLS vhost with WSS)
#   TI_SSL_CERT     certificate file               (optional; self-signed snakeoil if empty)
#   TI_SSL_KEY      private key file
#   TI_SSL_CHAIN    intermediate chain file        (optional)
#   TI_SERVER_NAME  ServerName for both vhosts     (optional; needed to share a port
#                                                   with existing vhosts, e.g. game.example.org)
#   TI_NODE_MAJOR   Node major version to install  (default 26, current LTS)
#   TI_DEPLOY_HOOK  1 = enable deploy.php GitHub webhook (needs PHP in Apache)
#   TI_DEPLOY_BRANCH branch the webhook deploys     (default: current branch of the checkout)
#   TI_BASE_PATH    sub path under an existing vhost, e.g. /games/tactical-island
#   TI_PUBLIC_URL   public address for the link preview (default from TI_SERVER_NAME + TI_BASE_PATH)
#                   (writes /etc/apache2/tactical-island/include.conf; the existing
#                   vhost needs one line: IncludeOptional <that file>). TI_HTTP_PORT,
#                   TI_HTTPS_PORT and the TLS settings are not used then.
#   TI_SKIP_APT     1 = skip apt (used by automatic deployments)
#   TI_TURNSTILE_SITEKEY / TI_TURNSTILE_SECRET
#                   Cloudflare Turnstile keys: enable the human check before the game.
#                   Stored in /etc/tactical-island/turnstile.env (not in the repo) and
#                   kept on later runs; TI_TURNSTILE=off removes them again.

set -euo pipefail

TI_DIR="${TI_DIR:-/opt/tactical-island}"
TI_USER="${TI_USER:-tactical}"
TI_NODE_PORT="${TI_NODE_PORT:-3080}"
TI_HTTP_PORT="${TI_HTTP_PORT:-8088}"
TI_HTTPS_PORT="${TI_HTTPS_PORT:-}"
TI_SSL_CERT="${TI_SSL_CERT:-}"
TI_SSL_KEY="${TI_SSL_KEY:-}"
TI_SSL_CHAIN="${TI_SSL_CHAIN:-}"
TI_SERVER_NAME="${TI_SERVER_NAME:-}"
TI_NODE_MAJOR="${TI_NODE_MAJOR:-26}"
TI_DEPLOY_HOOK="${TI_DEPLOY_HOOK:-0}"
TI_DEPLOY_BRANCH="${TI_DEPLOY_BRANCH:-}"
TI_SKIP_APT="${TI_SKIP_APT:-0}"
TI_TURNSTILE_SITEKEY="${TI_TURNSTILE_SITEKEY:-}"
TI_TURNSTILE_SECRET="${TI_TURNSTILE_SECRET:-}"
TI_TURNSTILE="${TI_TURNSTILE:-}"
TI_BASE_PATH="${TI_BASE_PATH:-}"
TI_BASE_PATH="${TI_BASE_PATH%/}"
TI_PUBLIC_URL="${TI_PUBLIC_URL:-}"

SERVICE=tactical-island
SITE_NAME="zz-${SERVICE}"
SITE_FILE="/etc/apache2/sites-available/${SITE_NAME}.conf"
UNIT_FILE="/etc/systemd/system/${SERVICE}.service"
TI_DIR="${TI_DIR%/}"
APP_DIR="$TI_DIR"
CACHE_DIR="/var/cache/$SERVICE"
DEPLOY_ETC="/etc/$SERVICE"
DEPLOY_STATE="/var/lib/$SERVICE"
INCLUDE_DIR="/etc/apache2/$SERVICE"
INCLUDE_FILE="$INCLUDE_DIR/include.conf"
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
    a2dissite -q "$SITE_NAME" || true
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
  systemctl disable --now "${SERVICE}-deploy.path" 2>/dev/null || true
  rm -f "/etc/systemd/system/${SERVICE}-deploy.path" "/etc/systemd/system/${SERVICE}-deploy.service"
  systemctl daemon-reload
  rm -rf "$DEPLOY_ETC" "$DEPLOY_STATE"
  if [[ -f "$INCLUDE_FILE" ]]; then
    rm -rf "$INCLUDE_DIR"
    apache2ctl configtest >/dev/null 2>&1 && systemctl reload apache2
    log "Include-Datei entfernt. Die Zeile «IncludeOptional $INCLUDE_FILE» im VirtualHost kann bleiben oder gelöscht werden."
  fi
  id "$TI_USER" >/dev/null 2>&1 && userdel "$TI_USER" || true
  log "Fertig. Node.js und Apache bleiben installiert."
  exit 0
fi

[[ -f "$SRC_DIR/package.json" && -d "$SRC_DIR/src/server" ]] \
  || die "Skript muss aus dem Repository heraus laufen (scripts/install-ubuntu.sh)."
[[ "$TI_NODE_PORT" =~ ^[0-9]+$ && "$TI_HTTP_PORT" =~ ^[0-9]+$ && "$TI_HTTPS_PORT" =~ ^[0-9]*$ ]] \
  || die "Ports müssen Zahlen sein."
[[ -z "$TI_BASE_PATH" || "$TI_BASE_PATH" =~ ^(/[A-Za-z0-9._-]+)+$ ]] \
  || die "TI_BASE_PATH muss wie /games/tactical-island aussehen (ohne Leerzeichen, ohne Slash am Ende)."
[[ -z "$TI_PUBLIC_URL" || "$TI_PUBLIC_URL" =~ ^https?://[A-Za-z0-9.:-]+(/[A-Za-z0-9._~-]*)*$ ]] \
  || die "TI_PUBLIC_URL muss wie https://example.org/games/tactical-island/ aussehen."

# ---------------------------------------------------------------- packages
if [[ "$TI_SKIP_APT" != 1 ]]; then
  log "Pakete prüfen (curl, rsync, apache2)"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl gnupg rsync iproute2 git apache2 >/dev/null
fi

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
# Link preview: social platforms need absolute URLs for og:image and og:url.
PUBLIC_URL="$TI_PUBLIC_URL"
if [[ -z "$PUBLIC_URL" && -n "$TI_SERVER_NAME" ]]; then
  if [[ -n "$TI_BASE_PATH" ]]; then PUBLIC_URL="https://$TI_SERVER_NAME$TI_BASE_PATH/"
  elif [[ -n "$TI_HTTPS_PORT" ]]; then PUBLIC_URL="https://$TI_SERVER_NAME:$TI_HTTPS_PORT/"
  else PUBLIC_URL="http://$TI_SERVER_NAME:$TI_HTTP_PORT/"; fi
fi
if [[ -n "$PUBLIC_URL" ]]; then
  PUBLIC_URL="${PUBLIC_URL%/}/"
  log "Link-Vorschau auf $PUBLIC_URL setzen"
  sed -i \
    -e "s#content=\"\./og-image\.jpg\"#content=\"${PUBLIC_URL}og-image.jpg\"#g" \
    -e "s#<meta property=\"og:type\"#<meta property=\"og:url\" content=\"${PUBLIC_URL}\" />\n    &#" \
    "$APP_DIR/dist/client/index.html"
fi
chmod -R a+rX "$APP_DIR/dist" "$APP_DIR/node_modules"

# ---------------------------------------------------------------- human check
TURNSTILE_ENV="$DEPLOY_ETC/turnstile.env"
if [[ "$TI_TURNSTILE" == off ]]; then
  rm -f "$TURNSTILE_ENV"
  log "Captcha (Cloudflare Turnstile) ausgeschaltet"
elif [[ -n "$TI_TURNSTILE_SITEKEY" || -n "$TI_TURNSTILE_SECRET" ]]; then
  [[ -n "$TI_TURNSTILE_SITEKEY" && -n "$TI_TURNSTILE_SECRET" ]] \
    || die "Für das Captcha braucht es TI_TURNSTILE_SITEKEY und TI_TURNSTILE_SECRET."
  [[ "$TI_TURNSTILE_SITEKEY$TI_TURNSTILE_SECRET" =~ ^[A-Za-z0-9_-]+$ ]] \
    || die "Turnstile-Keys enthalten ungültige Zeichen."
  install -d -m 755 "$DEPLOY_ETC"
  install -m 640 -o root -g "$TI_USER" /dev/null "$TURNSTILE_ENV"
  printf 'TURNSTILE_SITEKEY=%s\nTURNSTILE_SECRET=%s\n' "$TI_TURNSTILE_SITEKEY" "$TI_TURNSTILE_SECRET" >"$TURNSTILE_ENV"
  log "Captcha (Cloudflare Turnstile) eingerichtet"
elif [[ -f "$TURNSTILE_ENV" ]]; then
  chgrp "$TI_USER" "$TURNSTILE_ENV"
  log "Captcha (Cloudflare Turnstile) bleibt eingeschaltet"
fi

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
# Optional Cloudflare Turnstile keys (human check), see TI_TURNSTILE_SITEKEY
EnvironmentFile=-$DEPLOY_ETC/turnstile.env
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

# ---------------------------------------------------------------- deploy hook
DEPLOY_LINES=""
if [[ "$TI_DEPLOY_HOOK" == 1 ]]; then
  log "Deploy-Webhook einrichten (deploy.php)"
  if ! apache2ctl -M 2>/dev/null | grep -q php \
     && ! compgen -G "/etc/apache2/conf-enabled/php*-fpm.conf" >/dev/null; then
    die "Apache führt kein PHP aus. PHP für Apache einrichten (z. B. php-fpm) und erneut starten, oder ohne TI_DEPLOY_HOOK installieren."
  fi
  SRC_OWNER="$(stat -c %U "$SRC_DIR")"
  git_src() { runuser -u "$SRC_OWNER" -- git -C "$SRC_DIR" "$@"; }
  git_src rev-parse --git-dir >/dev/null 2>&1 || die "$SRC_DIR ist kein Git-Repository; der Webhook braucht einen Git-Checkout."
  [[ -n "$TI_DEPLOY_BRANCH" ]] || TI_DEPLOY_BRANCH="$(git_src rev-parse --abbrev-ref HEAD)"
  [[ "$TI_DEPLOY_BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || die "Ungültiger Branch-Name: $TI_DEPLOY_BRANCH"

  install -d -m 755 "$DEPLOY_ETC"
  install -d -m 755 "$DEPLOY_STATE"
  install -d -m 770 -o root -g www-data "$DEPLOY_STATE/trigger"

  DEPLOY_SECRET=""
  [[ -f "$DEPLOY_ETC/deploy.ini" ]] && DEPLOY_SECRET="$(sed -nE 's/^secret *= *"?([A-Za-z0-9]+)"?$/\1/p' "$DEPLOY_ETC/deploy.ini")"
  [[ -n "$DEPLOY_SECRET" ]] || DEPLOY_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  cat >"$DEPLOY_ETC/deploy.ini" <<EOF
; Tactical Island deploy webhook, generated by scripts/install-ubuntu.sh
secret  = "$DEPLOY_SECRET"
branch  = "$TI_DEPLOY_BRANCH"
trigger = "$DEPLOY_STATE/trigger/request"
EOF
  chown root:www-data "$DEPLOY_ETC/deploy.ini"
  chmod 640 "$DEPLOY_ETC/deploy.ini"

  # Runner: pull the configured branch and re-run this installer with the same settings.
  {
    echo '#!/usr/bin/env bash'
    echo '# Tactical Island deploy runner, generated by scripts/install-ubuntu.sh'
    echo 'set -euo pipefail'
    printf 'SRC=%q\nOWNER=%q\nBRANCH=%q\n' "$SRC_DIR" "$SRC_OWNER" "$TI_DEPLOY_BRANCH"
    echo 'echo "Deploy: $(cat '"$DEPLOY_STATE"'/trigger/request 2>/dev/null || echo manual)"'
    echo 'runuser -u "$OWNER" -- git -C "$SRC" fetch --quiet origin "$BRANCH"'
    echo 'runuser -u "$OWNER" -- git -C "$SRC" merge --ff-only --quiet FETCH_HEAD'
    printf 'exec env TI_SKIP_APT=1 TI_DEPLOY_HOOK=1'
    for v in TI_DIR TI_USER TI_NODE_PORT TI_HTTP_PORT TI_HTTPS_PORT TI_SSL_CERT TI_SSL_KEY TI_SSL_CHAIN TI_SERVER_NAME TI_DEPLOY_BRANCH TI_BASE_PATH TI_PUBLIC_URL; do
      printf ' %s=%q' "$v" "${!v}"
    done
    echo ' "$SRC/scripts/install-ubuntu.sh"'
  } >"$DEPLOY_ETC/deploy.sh"
  chmod 750 "$DEPLOY_ETC/deploy.sh"

  cat >"/etc/systemd/system/${SERVICE}-deploy.service" <<EOF
[Unit]
Description=Tactical Island deployment (git pull + build + restart)

[Service]
Type=oneshot
ExecStart=$DEPLOY_ETC/deploy.sh
TimeoutStartSec=900
EOF
  cat >"/etc/systemd/system/${SERVICE}-deploy.path" <<EOF
[Unit]
Description=Watch for Tactical Island deploy requests from deploy.php

[Path]
PathChanged=$DEPLOY_STATE/trigger/request
Unit=${SERVICE}-deploy.service

[Install]
WantedBy=paths.target
EOF
  systemctl daemon-reload
  systemctl enable --now "${SERVICE}-deploy.path" >/dev/null 2>&1

  DEPLOY_LINES="# GitHub webhook (deploy.php); it only writes a trigger file
    Alias $TI_BASE_PATH/deploy.php $APP_DIR/deploy.php
    <Location \"$TI_BASE_PATH/deploy.php\">
        Require all granted
        SetEnv TI_DEPLOY_CONFIG $DEPLOY_ETC/deploy.ini
    </Location>"
fi

# ---------------------------------------------------------------- apache: sub path
# The game lives under a path of an existing vhost. We only write our own include
# file; the vhost gets one IncludeOptional line (by the administrator). Alias maps the
# whole path to the built client, so nothing else of the checkout (source, .git,
# scripts) is reachable through it, even if the checkout lies inside the DocumentRoot.
if [[ -n "$TI_BASE_PATH" ]]; then
  log "Apache-Module aktivieren (proxy proxy_http proxy_wstunnel headers alias)"
  a2enmod -q proxy proxy_http proxy_wstunnel headers alias >/dev/null
  # Switching from the own-port mode: drop our former site (and its Listen ports).
  if [[ -f "$SITE_FILE" ]]; then
    log "Bisherige eigene Apache-Site $SITE_FILE entfernen (Unterpfad-Modus)"
    a2dissite -q "$SITE_NAME" >/dev/null 2>&1 || true
    rm -f "$SITE_FILE"
  fi
  install -d -m 755 "$INCLUDE_DIR"
  INCLUDE_BACKUP=""
  if [[ -f "$INCLUDE_FILE" ]]; then
    INCLUDE_BACKUP="$(mktemp)"
    cp "$INCLUDE_FILE" "$INCLUDE_BACKUP"
  fi
  B="$TI_BASE_PATH"
  log "Apache-Include $INCLUDE_FILE schreiben ($B/)"
  cat >"$INCLUDE_FILE" <<INCLUDE_EOF
# Tactical Island under $B/, generated by scripts/install-ubuntu.sh.
# Include it inside the VirtualHost that serves the site:
#   IncludeOptional $INCLUDE_FILE

# Node server: WebSocket game endpoint, API (human check) and health check
ProxyPass        $B/ws      ws://127.0.0.1:$TI_NODE_PORT/ws
ProxyPass        $B/api     http://127.0.0.1:$TI_NODE_PORT/api
ProxyPassReverse $B/api     http://127.0.0.1:$TI_NODE_PORT/api
ProxyPass        $B/healthz http://127.0.0.1:$TI_NODE_PORT/healthz
ProxyPassReverse $B/healthz http://127.0.0.1:$TI_NODE_PORT/healthz
<Location "$B/api">
    RequestHeader set X-Forwarded-Proto "https" "expr=%{HTTPS} == 'on'"
</Location>

$DEPLOY_LINES

# Static client; everything else below $B/ maps to the build output only
RedirectMatch 301 ^$B\$ $B/
Alias $B/ $APP_DIR/dist/client/
<Directory $APP_DIR/dist/client>
    Options -Indexes +FollowSymLinks
    AllowOverride None
    Require all granted
    DirectoryIndex index.html
    Header always set X-Content-Type-Options "nosniff"
    <Files "index.html">
        Header set Cache-Control "no-cache"
    </Files>
</Directory>
<Directory $APP_DIR/dist/client/assets>
    Header set Cache-Control "public, max-age=31536000, immutable"
</Directory>
INCLUDE_EOF
  chmod 644 "$INCLUDE_FILE"

  INCLUDED_BY="$(grep -RlsF "$INCLUDE_FILE" /etc/apache2/sites-enabled/ /etc/apache2/conf-enabled/ 2>/dev/null | head -n1 || true)"
  if [[ -n "$INCLUDED_BY" ]]; then
    if ! apache2ctl configtest 2>/tmp/ti-configtest.log; then
      cat /tmp/ti-configtest.log >&2
      if [[ -n "$INCLUDE_BACKUP" ]]; then cp "$INCLUDE_BACKUP" "$INCLUDE_FILE"; else rm -f "$INCLUDE_FILE"; fi
      die "Apache-Konfiguration ungültig, Include-Datei zurückgenommen. Bestehende Sites sind unverändert."
    fi
    systemctl reload apache2 || die "Apache-Reload fehlgeschlagen. Log: journalctl -u apache2 -n 50"
    log "Eingebunden in $INCLUDED_BY, Apache neu geladen"
  fi
  if [[ -n "$INCLUDE_BACKUP" ]]; then rm -f "$INCLUDE_BACKUP"; fi

  # Direct check of the Node server; through Apache only once the vhost includes the file.
  sleep 1
  curl -fsS "http://127.0.0.1:$TI_NODE_PORT/healthz" >/dev/null || die "Node-Server antwortet nicht. Log: journalctl -u $SERVICE -n 50"
  PUBLIC="https://${TI_SERVER_NAME:-<domain>}$B/"
  if [[ -n "$INCLUDED_BY" && -n "$TI_SERVER_NAME" ]]; then
    RESOLVE=(--resolve "$TI_SERVER_NAME:443:127.0.0.1")
    curl -kfsS "${RESOLVE[@]}" "https://$TI_SERVER_NAME$B/healthz" >/dev/null \
      || die "Apache leitet $B/healthz nicht weiter. Steht IncludeOptional im VirtualHost für $TI_SERVER_NAME:443?"
    curl -kfsS "${RESOLVE[@]}" "https://$TI_SERVER_NAME$B/" | grep -qi '<html' \
      || die "Apache liefert den Client unter $B/ nicht aus (RewriteRules oder .htaccess im DocumentRoot?)."
    if [[ "$TI_DEPLOY_HOOK" == 1 ]]; then
      code="$(curl -ks -o /dev/null -w '%{http_code}' "${RESOLVE[@]}" -X POST -d '{}' "https://$TI_SERVER_NAME$B/deploy.php")"
      [[ "$code" == 403 ]] || die "deploy.php antwortet mit HTTP $code statt 403 (wird PHP ausgeführt?)."
    fi
    log "Tactical Island läuft: $PUBLIC"
  elif [[ -z "$INCLUDED_BY" ]]; then
    log "Fast fertig: Diese eine Zeile in den VirtualHost (Port 443) der Website eintragen:"
    echo
    echo "        IncludeOptional $INCLUDE_FILE"
    echo
    echo "    Danach: sudo apache2ctl configtest && sudo systemctl reload apache2"
    echo "    Dann läuft das Spiel unter $PUBLIC"
  else
    log "Tactical Island läuft: $PUBLIC (TI_SERVER_NAME setzen, um die Prüfung über Apache zu aktivieren)"
  fi
  echo "    Status:  systemctl status $SERVICE"
  echo "    Log:     journalctl -u $SERVICE -f"
  if [[ "$TI_DEPLOY_HOOK" == 1 ]]; then
    echo "    GitHub-Webhook: Payload URL ${PUBLIC}deploy.php, Content type application/json, Event push"
    echo "                    Secret: sudo grep secret $DEPLOY_ETC/deploy.ini"
    echo "    Deploy-Log:     journalctl -u ${SERVICE}-deploy -f"
  fi
  exit 0
fi

# ---------------------------------------------------------------- apache
# Existing sites are never touched. Our site file sorts last ("zz-"), so it can
# never become the default vhost of a port that another site already uses.
MODS=(proxy proxy_http proxy_wstunnel headers)
[[ -n "$TI_HTTPS_PORT" ]] && MODS+=(ssl)
log "Apache-Module aktivieren (${MODS[*]})"
a2enmod -q "${MODS[@]}" >/dev/null

APACHE_CONF_PATHS=(/etc/apache2/apache2.conf /etc/apache2/ports.conf /etc/apache2/conf-enabled /etc/apache2/sites-enabled /etc/apache2/mods-enabled)

# Is the port already opened by a Listen directive outside our own site file?
apache_listens() {
  grep -RqsE "^\s*Listen\s+([^[:space:]]*:)?$1(\s|$)" "${APACHE_CONF_PATHS[@]}" \
    --exclude="${SITE_NAME}.conf"
}
# Enabled vhosts of other sites on this port (from apache2ctl -S).
other_vhosts() {
  apache2ctl -S 2>/dev/null | grep -E "(:$1[[:space:]]|port $1[[:space:]])" \
    | grep -oE '\(/etc/apache2/[^:)]+' | tr -d '(' | grep -v "/${SITE_NAME}.conf$" | sort -u || true
}

LISTEN_LINES=""
prepare_port() { # $1 port, $2 protocol (http|https)
  local port="$1" proto="$2" others
  if apache_listens "$port"; then
    others="$(other_vhosts "$port")"
    if [[ -n "$others" && -z "$TI_SERVER_NAME" ]]; then
      die "Port $port wird schon von diesen Sites genutzt:
$others
Entweder einen freien Port wählen oder TI_SERVER_NAME setzen (namensbasierter VirtualHost neben den bestehenden)."
    fi
  elif port_busy "$port" && ! grep -qs "^Listen $port" "$SITE_FILE"; then
    die "Port $port ist von einem anderen Programm belegt. Anderen Port wählen."
  else
    if [[ "$proto" == https ]]; then LISTEN_LINES+="Listen $port https"$'\n'
    else LISTEN_LINES+="Listen $port"$'\n'; fi
  fi
}
prepare_port "$TI_HTTP_PORT" http

SSL_LINES=""
if [[ -n "$TI_HTTPS_PORT" ]]; then
  [[ "$TI_HTTPS_PORT" != "$TI_HTTP_PORT" ]] || die "TI_HTTP_PORT und TI_HTTPS_PORT müssen verschieden sein."
  prepare_port "$TI_HTTPS_PORT" https
  if [[ -z "$TI_SSL_CERT" ]]; then
    log "Kein Zertifikat angegeben: verwende selbstsigniertes Snakeoil-Zertifikat (Browser-Warnung)"
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ssl-cert >/dev/null
    TI_SSL_CERT=/etc/ssl/certs/ssl-cert-snakeoil.pem
    TI_SSL_KEY=/etc/ssl/private/ssl-cert-snakeoil.key
  fi
  [[ -r "$TI_SSL_CERT" ]] || die "Zertifikat $TI_SSL_CERT nicht lesbar."
  [[ -r "$TI_SSL_KEY" ]] || die "Schlüssel ${TI_SSL_KEY:-(TI_SSL_KEY fehlt)} nicht lesbar."
  SSL_LINES="SSLEngine on
    SSLCertificateFile $TI_SSL_CERT
    SSLCertificateKeyFile $TI_SSL_KEY
    RequestHeader set X-Forwarded-Proto \"https\""
  if [[ -n "$TI_SSL_CHAIN" ]]; then
    [[ -r "$TI_SSL_CHAIN" ]] || die "Zertifikatskette $TI_SSL_CHAIN nicht lesbar."
    SSL_LINES+=$'\n'"    SSLCertificateChainFile $TI_SSL_CHAIN"
  fi
fi

NAME_LINE=""
[[ -n "$TI_SERVER_NAME" ]] && NAME_LINE="ServerName $TI_SERVER_NAME"

vhost() { # $1 port, $2 extra lines (TLS)
  cat <<EOF
<VirtualHost *:$1>
    $NAME_LINE
    $2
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
    ProxyPass        /api     http://127.0.0.1:$TI_NODE_PORT/api
    ProxyPassReverse /api     http://127.0.0.1:$TI_NODE_PORT/api
    ProxyTimeout 3600

    $DEPLOY_LINES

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
}

SITE_BACKUP=""
if [[ -f "$SITE_FILE" ]]; then
  SITE_BACKUP="$(mktemp)"
  cp "$SITE_FILE" "$SITE_BACKUP"
fi
WAS_ENABLED=false
[[ -e "/etc/apache2/sites-enabled/${SITE_NAME}.conf" ]] && WAS_ENABLED=true

rollback() {
  if [[ -n "$SITE_BACKUP" ]]; then
    cp "$SITE_BACKUP" "$SITE_FILE"
    $WAS_ENABLED || a2dissite -q "$SITE_NAME" >/dev/null || true
  else
    a2dissite -q "$SITE_NAME" >/dev/null 2>&1 || true
    rm -f "$SITE_FILE"
  fi
}

log "Apache-Site $SITE_FILE schreiben"
{
  echo "# Tactical Island, generated by scripts/install-ubuntu.sh"
  printf '%s' "$LISTEN_LINES"
  vhost "$TI_HTTP_PORT" ""
  if [[ -n "$TI_HTTPS_PORT" ]]; then vhost "$TI_HTTPS_PORT" "$SSL_LINES"; fi
} >"$SITE_FILE"

a2ensite -q "$SITE_NAME" >/dev/null
if ! apache2ctl configtest 2>/tmp/ti-configtest.log; then
  cat /tmp/ti-configtest.log >&2
  rollback
  die "Apache-Konfiguration ungültig, Änderung zurückgenommen. Bestehende Sites sind unverändert."
fi
# Graceful reload: running connections of other sites are not interrupted,
# new Listen ports are opened as well.
if ! systemctl reload apache2 || ! { sleep 1; systemctl is-active --quiet apache2; }; then
  rollback
  systemctl reload apache2 || systemctl restart apache2 || true
  die "Apache-Reload fehlgeschlagen, Änderung zurückgenommen. Log: journalctl -u apache2 -n 50"
fi
[[ -n "$SITE_BACKUP" ]] && rm -f "$SITE_BACKUP"

# ---------------------------------------------------------------- verify
HOST_HDR=()
[[ -n "$TI_SERVER_NAME" ]] && HOST_HDR=(-H "Host: $TI_SERVER_NAME")
sleep 1
check() { # $1 base URL
  curl -kfsS "${HOST_HDR[@]}" "$1/healthz" >/dev/null \
    || die "Apache leitet $1/healthz nicht weiter. Log: /var/log/apache2/${SERVICE}_error.log"
  curl -kfsS "${HOST_HDR[@]}" "$1/" | grep -qi '<html' \
    || die "Apache liefert den Client unter $1/ nicht aus."
}
check "http://127.0.0.1:$TI_HTTP_PORT"
[[ -n "$TI_HTTPS_PORT" ]] && check "https://127.0.0.1:$TI_HTTPS_PORT"
if [[ "$TI_DEPLOY_HOOK" == 1 ]]; then
  code="$(curl -s -o /dev/null -w '%{http_code}' "${HOST_HDR[@]}" -X POST -d '{}' "http://127.0.0.1:$TI_HTTP_PORT/deploy.php")"
  [[ "$code" == 403 ]] || die "deploy.php antwortet mit HTTP $code statt 403 (wird PHP ausgeführt?)."
fi

HOST_SHOWN="${TI_SERVER_NAME:-$(hostname -I | awk '{print $1}')}"
URLS="http://$HOST_SHOWN:$TI_HTTP_PORT/"
[[ -n "$TI_HTTPS_PORT" ]] && URLS+="  https://$HOST_SHOWN:$TI_HTTPS_PORT/"

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  printf '\nHinweis: ufw ist aktiv. Port(s) freigeben mit: sudo ufw allow %s/tcp %s\n' \
    "$TI_HTTP_PORT" "${TI_HTTPS_PORT:+&& sudo ufw allow $TI_HTTPS_PORT/tcp}"
fi

log "Tactical Island läuft: $URLS"
echo "    Status:  systemctl status $SERVICE"
echo "    Log:     journalctl -u $SERVICE -f"
VARS=""
[[ "$TI_DIR" != /opt/tactical-island ]] && VARS+="TI_DIR=$TI_DIR "
[[ "$TI_HTTP_PORT" != 8088 ]] && VARS+="TI_HTTP_PORT=$TI_HTTP_PORT "
[[ "$TI_NODE_PORT" != 3080 ]] && VARS+="TI_NODE_PORT=$TI_NODE_PORT "
[[ -n "$TI_HTTPS_PORT" ]] && VARS+="TI_HTTPS_PORT=$TI_HTTPS_PORT "
[[ -n "$TI_SSL_CERT" && "$TI_SSL_CERT" != /etc/ssl/certs/ssl-cert-snakeoil.pem ]] && VARS+="TI_SSL_CERT=$TI_SSL_CERT TI_SSL_KEY=$TI_SSL_KEY "
[[ -n "$TI_SSL_CHAIN" ]] && VARS+="TI_SSL_CHAIN=$TI_SSL_CHAIN "
[[ -n "$TI_SERVER_NAME" ]] && VARS+="TI_SERVER_NAME=$TI_SERVER_NAME "
[[ -n "$TI_BASE_PATH" ]] && VARS+="TI_BASE_PATH=$TI_BASE_PATH "
[[ -n "$TI_PUBLIC_URL" ]] && VARS+="TI_PUBLIC_URL=$TI_PUBLIC_URL "
[[ "$TI_DEPLOY_HOOK" == 1 ]] && VARS+="TI_DEPLOY_HOOK=1 TI_DEPLOY_BRANCH=$TI_DEPLOY_BRANCH "
echo "    Update:  git pull && sudo ${VARS}./scripts/install-ubuntu.sh"
if [[ "$TI_DEPLOY_HOOK" == 1 ]]; then
  echo
  echo "    GitHub-Webhook (Repo > Settings > Webhooks > Add webhook):"
  echo "      Payload URL:  ${URLS%% *}deploy.php   (bzw. öffentliche Adresse)"
  echo "      Content type: application/json, Event: push"
  echo "      Secret:       sudo grep secret $DEPLOY_ETC/deploy.ini"
  echo "    Deploy-Log:     journalctl -u ${SERVICE}-deploy -f"
fi
