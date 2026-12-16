# Installation on Ubuntu (native, without Docker)

Tested with Ubuntu 24.04 LTS and Apache 2.4. The script `scripts/install-ubuntu.sh` sets everything up and can be run again for updates.

## What the script does

| Step | Result |
|---|---|
| Node.js | Installs Node 26 LTS from NodeSource if no Node ≥ 20 is present |
| Build | Builds in place if the repository already sits in the target folder; otherwise copies to `TI_DIR` (default `/opt/tactical-island`). Runs `npm ci`, `npm run build`, removes dev dependencies |
| User | System user `tactical` without a login shell |
| systemd | Service `tactical-island`; Node listens only on `127.0.0.1:3080` |
| Apache | Own site `zz-tactical-island.conf` for HTTP and optionally HTTPS: serves the client statically and forwards `/ws` (WebSocket/WSS, `mod_proxy_wstunnel`), `/api` and `/healthz` to Node. In sub path mode only an include file instead (see below) |
| Check | Tests `/healthz` and the start page through Apache |

Existing Apache sites are left unchanged:

- A port already opened with `Listen` (e.g. in `ports.conf`) is not added twice.
- If another site uses the same port, the script stops unless `TI_SERVER_NAME` is set (name-based virtual host alongside). The site is named `zz-…` and loads last, so it never becomes the default virtual host of a shared port.
- `apache2ctl configtest` runs before loading; Apache is only reloaded gracefully (`reload`). On an error the change is rolled back. No database is needed: game rooms live in the memory of the Node server.

## Installation

```bash
git clone https://github.com/noviceiii/tactical-island.git ~/tactical-island
cd ~/tactical-island
sudo ./scripts/install-ubuntu.sh
```

Then open `http://<server-ip>:8088/` in a browser.

**Variant: repository directly in the target folder**, e.g. under `/var/www`. The script then builds there as the owner of the folder, and `git pull` works as usual:

```bash
cd /var/www
git clone https://github.com/noviceiii/tactical-island.git tactical-island
cd tactical-island
sudo TI_DIR="$PWD" TI_HTTP_PORT=8090 TI_HTTPS_PORT=8443 ./scripts/install-ubuntu.sh
```

Another folder that is not empty is never overwritten.

## Settings

Pass them as environment variables after `sudo`, e.g. `sudo TI_HTTP_PORT=9000 ./scripts/install-ubuntu.sh`.

| Variable | Default | Meaning |
|---|---|---|
| `TI_BASE_PATH` | empty | Sub path under an existing virtual host, e.g. `/games/tactical-island`; then no own virtual host and no own ports (see below) |
| `TI_HTTP_PORT` | `8088` | Apache HTTP port for the game |
| `TI_HTTPS_PORT` | empty | Additional HTTPS port; the client connects there via `wss://` automatically |
| `TI_SSL_CERT` / `TI_SSL_KEY` | empty | Certificate and key; empty = self-signed snakeoil certificate (browser warning) |
| `TI_SSL_CHAIN` | empty | Optional intermediate certificates |
| `TI_SERVER_NAME` | empty | `ServerName`, e.g. `game.example.org`; needed to share a port with existing sites. Also used for the absolute link preview URL |
| `TI_PUBLIC_URL` | derived | Public address of the game for the link preview image; default `https://TI_SERVER_NAME` + `TI_BASE_PATH` + `/` |
| `TI_NODE_PORT` | `3080` | Internal port of the Node server (localhost only) |
| `TI_DIR` | `/opt/tactical-island` | Installation folder |
| `TI_USER` | `tactical` | Service user |
| `TI_NODE_MAJOR` | `26` | Node major version if Node has to be installed |
| `TI_DEPLOY_HOOK` | `0` | `1` sets up the GitHub webhook `deploy.php` (see below) |
| `TI_DEPLOY_BRANCH` | current branch | Branch whose pushes are deployed |
| `TI_TURNSTILE_SITEKEY` / `TI_TURNSTILE_SECRET` | empty | Cloudflare Turnstile keys; enable the captcha before the start (see below) |
| `TI_TURNSTILE` | empty | `off` disables a configured captcha again |

Give the same variables again when updating.

## Sub path under an existing virtual host (e.g. port 443)

If the server already runs a website on port 443 (with a certificate), the game can run as a sub path of it, e.g. `https://example.org/games/tactical-island/`. The script then creates **no** own virtual host and **no** ports, only an include file `/etc/apache2/tactical-island/include.conf` with:

- Reverse proxy for `…/ws` (WebSocket), `…/api` and `…/healthz` to the Node server (localhost)
- `Alias` to the built client (`dist/client`); source code, `.git` etc. stay unreachable
- optionally `…/deploy.php` (webhook)

A former own site `zz-tactical-island.conf` from an earlier installation is removed.

```bash
cd /path/to/website/games
sudo git clone https://github.com/noviceiii/tactical-island.git
cd tactical-island
sudo TI_DIR="$PWD" TI_BASE_PATH=/games/tactical-island TI_SERVER_NAME=example.org ./scripts/install-ubuntu.sh
```

Then add this line **once** inside the existing `<VirtualHost *:443>` of the website and reload Apache:

```apache
IncludeOptional /etc/apache2/tactical-island/include.conf
```

```bash
sudo apache2ctl configtest && sudo systemctl reload apache2
```

Running the script again then checks the game, API and webhook over HTTPS. Other virtual hosts and installations stay unchanged; only the modules `proxy`, `proxy_http`, `proxy_wstunnel`, `headers` and `alias` are enabled.

Notes:

- If the game lies below the DocumentRoot, `Alias` takes precedence over `.htaccess` rules of the folders above. Global `RewriteRule`s in the virtual host that send everything to a CMS must exclude the sub path.
- `TI_NODE_PORT` must be free (default `3080`).
- For the captcha, enter the website's host name in the Turnstile widget.

## Update

```bash
cd ~/tactical-island
git pull
sudo ./scripts/install-ubuntu.sh
```

Running online matches are lost when the server restarts.

## Captcha before the start (Cloudflare Turnstile)

Optionally the game shows a start screen with Cloudflare Turnstile before the menu. The server verifies the result with Cloudflare and sets a session cookie (12 hours, HttpOnly). Without this cookie it refuses connections to online play.

1. In the Cloudflare dashboard, create a widget under **Turnstile**. Enter the host name the game is reached at; the "Managed" mode is a good default.
2. Pass the site key and secret key once:

```bash
sudo TI_TURNSTILE_SITEKEY=<site-key> TI_TURNSTILE_SECRET=<secret-key> ./scripts/install-ubuntu.sh
```

The keys are stored in `/etc/tactical-island/turnstile.env` (readable only by root and the service user) and are kept on later updates. `TI_TURNSTILE=off` disables the captcha again. Without keys the game runs without a captcha.

The Node server reads the keys from the environment variables `TURNSTILE_SITEKEY` and `TURNSTILE_SECRET`, e.g. also with `docker run -e`.

## Link preview (Open Graph)

The page contains Open Graph and Twitter Card tags with the image `og-image.jpg` (1200 × 630). Many platforms (Facebook, LinkedIn, X) only accept an absolute image URL. The script therefore writes the absolute address into the built `index.html` when `TI_SERVER_NAME` or `TI_PUBLIC_URL` is set. Check the result with a link preview debugger of the platform; platforms cache previews, so a change may take a while to show.

## Automatic deployment (deploy.php)

With `TI_DEPLOY_HOOK=1` every push to the chosen branch updates the installation automatically. Requirements: Apache runs PHP (mod_php or php-fpm) and GitHub can reach the server.

| Part | Task |
|---|---|
| `deploy.php` | Reachable at `/deploy.php`. Checks the GitHub signature (HMAC SHA-256), event `push` and branch, then only writes a job file. PHP runs no commands and needs no sudo |
| `/etc/tactical-island/deploy.ini` | Secret, branch, path of the job file (readable only by root and www-data, not in the repository) |
| `tactical-island-deploy.path` | systemd watches the job file and starts `tactical-island-deploy.service` |
| `/etc/tactical-island/deploy.sh` | `git fetch` + `git merge --ff-only` as owner of the checkout, then this script with the same settings |

Setup on GitHub: repository → *Settings* → *Webhooks* → *Add webhook*

| Field | Value |
|---|---|
| Payload URL | `https://<public-address>/deploy.php` |
| Content type | `application/json` |
| Secret | Output of `sudo grep secret /etc/tactical-island/deploy.ini` |
| Events | *Just the push event* |

Deploy log: `journalctl -u tactical-island-deploy -f`. Trigger manually: `sudo systemctl start tactical-island-deploy`. Local changes in the checkout stop the deployment (`--ff-only`) instead of being overwritten.

## Operation

| Purpose | Command |
|---|---|
| Status | `systemctl status tactical-island` |
| Node log | `journalctl -u tactical-island -f` |
| Apache log | `/var/log/apache2/tactical-island_error.log` |
| Restart | `sudo systemctl restart tactical-island` |
| Remove | `sudo ./scripts/install-ubuntu.sh --uninstall` |

`--uninstall` removes the service, webhook, Apache site or include and the user `tactical`. For a copy the contents of `TI_DIR` are deleted, for a repository in the target folder only `node_modules` and `dist`. Give the same variables as for the installation. Node.js and Apache stay installed.

## Troubleshooting

| Problem | Solution |
|---|---|
| Page not reachable | Firewall: `sudo ufw allow 8088/tcp` |
| Port in use | Choose another port with `TI_HTTP_PORT`, `TI_HTTPS_PORT` or `TI_NODE_PORT`, or set `TI_SERVER_NAME` |
| Lobby does not connect | `sudo apache2ctl -M \| grep wstunnel` must show `proxy_wstunnel_module`; check the Apache log |
| Check existing sites | `sudo apache2ctl -S` lists all virtual hosts with port and file |
