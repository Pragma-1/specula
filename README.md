<p align="center">
  <img src="docs/logo.svg" alt="" width="88" height="88">
</p>

<h1 align="center">Specula</h1>

<p align="center">
  A self-hosted start page you build in the browser — no YAML, no restarts.<br>
  Drag, resize and arrange blocks; every change saves itself and shows up live in every open tab.
</p>

<p align="center">
  <a href="https://github.com/Pragma-1/Specula/actions/workflows/docker.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Pragma-1/Specula/docker.yml?branch=main&label=CI"></a>
  <a href="https://hub.docker.com/r/astaldoo/specula"><img alt="Docker image" src="https://img.shields.io/badge/docker-astaldoo%2Fspecula-171717?logo=docker&logoColor=white"></a>
  <a href="https://hub.docker.com/r/astaldoo/specula"><img alt="Docker pulls" src="https://img.shields.io/docker/pulls/astaldoo/specula?color=525252"></a>
  <a href="CHANGELOG.md"><img alt="Version 2.0.0" src="https://img.shields.io/badge/version-2.0.0-525252"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-525252"></a>
</p>

<p align="center">
  <img src="docs/screenshots/board-dark.webp" alt="A Specula board with app groups and status dots, search, clock with world times, weather, server resources, a Navidrome music player, a releases feed, bookmarks, a checklist and a calendar" width="880">
</p>

Specula looks like its sibling, the wiki [Fundus](https://github.com/Pragma-1/Fundus): the same greys, typeface, top bar and light/dark switch, so the two feel like one toolset.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Screenshots](#screenshots)
- [Using it](#using-it)
- [Connections](#connections)
- [Music](#music)
- [Moving from another dashboard](#moving-from-another-dashboard)
- [Data and backups](#data-and-backups)
- [Security](#security)
- [Development](#development)
- [Publishing](#publishing)
- [License](#license)

## Features

**Fast**

- The board is rendered by the server and is on screen with the page — nothing waits for scripts, nothing moves after loading. The editor, dialogs, the Markdown renderer and the music player are loaded only when they're used: the scripts a visitor needs to load the page are about 40 % smaller (quick launch and the like follow in the background once the page is idle).
- Clock and calendar arrive rendered in your own language and time zone from the second visit on (a small `specula_locale` cookie holds the browser's locale and time zone; nothing else).

**Building the board**

- Edit right on the page: click **Edit**, then drag blocks, pull any corner or edge to resize, double-click for settings. Nothing to restart, no config file to write.
- A fine grid — 48 columns and 9 px rows, so blocks line up exactly while the gaps stay even — that grows in every direction: push a block past the right or left edge and the page gets wider, like it gets longer downwards.
- Free placement: blocks stay exactly where you drop them, gaps included — nothing floats up. Widen one and its neighbours get narrower instead of jumping underneath; drag a block into a smaller gap and it fits itself in. Blocks that had to make way go back to their spot once there's room again.
- Several **boards** as tabs, and separate layouts for desktop, tablet and phone (generated from the wider one until you arrange them).
- **Live sync:** an edit in one tab appears in every other open tab and device. Conflicting edits are detected, never silently overwritten.
- Undo for removed blocks, duplicate blocks, copy or move blocks and single apps to other boards (or into another app group), automatic backups.

**Blocks**

| Block | What it does |
| --- | --- |
| App / App group | Links to your services as tiles, a list or compact bookmark chips. Status dot with response time, order custom (drag), A–Z, Z–A or random |
| Search | Filters your apps while you type, or searches the web; understands search shortcuts like `!yt lofi` |
| Clock | Any time zone, 12/24 h, optional greeting and extra world clocks |
| Calendar | Month view with your Sonarr/Radarr/Lidarr/Readarr releases and iCal calendars (Nextcloud, Google, Outlook…) on the days |
| Weather | Open-Meteo (no key), OpenWeatherMap, WeatherAPI.com, Google Weather or Apple Weather; find the place by name |
| Server resources | CPU, memory, disk and uptime of the host |
| RSS feed | Merges RSS/Atom feeds; fills in GitHub releases, YouTube channels and subreddits by name |
| Notes | Markdown with tables, task lists and links |
| Checklist | A to-do list you tick off right on the dashboard |
| Music | A full Navidrome/Subsonic player, or Spotify, YouTube and Deezer embeds |
| Service | Data and buttons from a connected service: downloads (qBittorrent, Transmission, Deluge, SABnzbd, NZBGet), Sonarr, Radarr, Lidarr, Readarr, Prowlarr, Seerr, Jellyfin, Emby, Plex, Pi-hole, AdGuard Home, UniFi, Home Assistant, Uptime Kuma, Glances, Beszel, Dash., Speedtest Tracker, PeaNUT, Immich, Nextcloud, Proxmox VE, TrueNAS, Docker, What's Up Docker, Traefik — see [Connections](#connections) |
| Releases | The newest version of projects on GitHub, GitLab, Codeberg and Docker Hub, new ones marked |
| Webhook button | One button that calls n8n, Home Assistant, Node-RED or any address, with an encrypted secret header |
| Embedded page | Any page that allows being embedded (Grafana, Uptime Kuma status pages …) |

**Getting around**

- **Quick launch** (`Ctrl/⌘+K`, or just start typing): every app on every board, typed addresses (`nas.lan:5000`), search shortcuts and web search in one box.
- Open apps in a new tab, the same tab, or **on top of the dashboard**; right-click any app for all options, Alt+click for the overlay.
- **Wall screen mode** (`?kiosk`): no top bar or edit button, optional rotation through boards, the pointer hides when idle.
- Installable as an app on phones and desktops.

**Looks and size**

- 30 presets in four groups (basics, from the black-and-white default to Slate, Harbour night and Paper; colour schemes like Nord, Dracula, Gruvbox and Catppuccin; styles like Synthwave, Terminal and Typewriter; sea and nature looks) and 27 self-hosted fonts; accent colour, font, background colour/gradient/image, top bar tint, block opacity and custom CSS on top.
- **Fits big screens:** the whole dashboard scales with the screen by default (125 % on a 2560 px monitor, about 190 % on 4K), and browser zoom works on top. Adjust it, fix it, or give one device — the TV — its own size.
- **Module zoom:** zoom the content of any block from 50 to 250 % without changing its place on the grid (`Ctrl`+scroll in edit mode). A zoomed-out block can then also be made smaller.
- Icons from [selfh.st/icons](https://selfh.st/icons/) and [dashboard-icons](https://github.com/homarr-labs/dashboard-icons) with a searchable picker, your own uploads, or the site's favicon.

**Operations**

- One small container, one data folder, no database. Runs as an unprivileged user (`PUID`/`PGID`) with a read-only file system and no capabilities. The image holds only Node.js, the few libraries it needs and Specula: no shell, no BusyBox, no package manager.
- Admin password with a one-time setup code from the log; optional private mode (sign-in required to view).
- Status checks run on the server, so internal hosts and self-signed HTTPS work.
- Import from **Homepage**, **Dashy** and **Homer**.

## Quick start

You need Docker with the Compose plugin.

```bash
mkdir specula && cd specula
curl -fsSLO https://raw.githubusercontent.com/Pragma-1/Specula/main/docker.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/Pragma-1/Specula/main/.env.example
```

In `.env`, set `SPECULA_PORT` (the port you open in the browser); every other value is explained in [`.env.example`](.env.example). Then start it and read the one-time setup code from the log:

```bash
docker compose -f docker.yaml up -d
docker logs specula | grep "Setup code"
```

Open `http://<host>:<SPECULA_PORT>`, click **Edit**, enter the setup code and choose the admin password. That's it.

> Anyone who can open the page can _look_ at the dashboard, including app addresses. Only you can change it. If it's reachable from the internet, turn on **Settings → General → Require sign-in to view**, or put it behind your proxy's login.

**Updating:** `docker compose -f docker.yaml pull && docker compose -f docker.yaml up -d`. Tags: `latest`, `2.0` (fixes only) and `2.0.0` (never moves). `latest` and `1.0` are also rebuilt every Monday with the base image's security fixes. See the [changelog](CHANGELOG.md).

**Behind a reverse proxy or Cloudflare Tunnel:** point it at `http://<host>:<SPECULA_PORT>`. Nothing else to set; keep the port itself on your LAN.

## Configuration

Everything about the dashboard is set in the browser. The environment only covers the container:

| Variable | Default | |
| --- | --- | --- |
| `SPECULA_PORT` | `3000` | Host port (`${SPECULA_PORT}:3000` in `docker.yaml`) |
| `SPECULA_DATA` | `./data` | Data folder on the host (`/data` in the container) |
| `PUID` / `PGID` | `1000` | User the server runs as, and owner of the data folder. `0` (root) is refused |
| `ADMIN_PASSWORD` | – | Sets the password on first start instead of the setup code; ignored once a password exists |
| `AUTH_DISABLED` | – | `true` lets everyone edit. Only behind a proxy that does the sign-in |

`docker.yaml` runs the container hardened: `no-new-privileges`, all capabilities dropped except the five the entrypoint needs to hand the data folder to `PUID:PGID` before it drops root for good, read-only root file system, `/tmp` as tmpfs. Only the variables listed there reach the container.

## Screenshots

<table>
  <tr>
    <td><img src="docs/screenshots/services-dark.webp" alt="Service blocks: qBittorrent downloads, upcoming Sonarr episodes, Seerr requests, Pi-hole, Proxmox nodes, TrueNAS pools, Jellyfin and Docker"></td>
    <td><img src="docs/screenshots/connection-form.webp" alt="Adding a qBittorrent connection; the test shows the version"></td>
  </tr>
  <tr>
    <td align="center">Connected services</td>
    <td align="center">Adding a connection</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/edit-mode.webp" alt="Edit mode: grid guides, block toolbars, corner handles"></td>
    <td><img src="docs/screenshots/quick-launch.webp" alt="Quick launch listing apps that match “na” and a web search"></td>
  </tr>
  <tr>
    <td align="center">Edit mode</td>
    <td align="center">Quick launch</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/look-settings.webp" alt="Look settings with presets, size and page width"></td>
    <td><img src="docs/screenshots/block-settings.webp" alt="App group settings with links, icons, order and content zoom"></td>
  </tr>
  <tr>
    <td align="center">Presets, size and page width</td>
    <td align="center">Block settings</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/board-light.webp" alt="The same board in the light theme"></td>
    <td><img src="docs/screenshots/kiosk.webp" alt="Wall screen mode on a 2560 px display"></td>
  </tr>
  <tr>
    <td align="center">Light theme</td>
    <td align="center">Wall screen at 2560 px</td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/phone.webp" alt="The board on a phone" width="260">
  &nbsp;
  <img src="docs/screenshots/music.webp" alt="The Navidrome player with an album open" width="420">
</p>

## Using it

| Key | |
| --- | --- |
| `Ctrl/⌘+K` | Quick launch |
| `/` | The board's search block (quick launch if there is none) |
| `e` | Edit mode on/off (`Shift+E` when "Start typing anywhere" is on) |
| `Esc` | Leave edit mode, close a dialog, leave wall-screen mode |
| `!key words` | Search shortcut, e.g. `!yt`, `!gh`, `!w` — editable under Settings → General |
| `Ctrl+Enter` / `Alt+Enter` | In search and quick launch: open in a new tab / on top of the dashboard |

- **Status lights** — green: answered (login pages count), red and pulsing: no answer or a server error, empty ring: not checked yet. Each light updates as soon as its own check is done (at most 5 s), and a reloaded page shows the last known state at once. Hover for the response time. A different address than the link can be checked, e.g. an internal IP or `/health`.
- **Sizes** — Settings → Look → Size: _Fit the screen_ (default) or _Fixed_, page width Standard/Wide/Full, and _Only on this device_ for a screen that needs its own size.
- **Module zoom** — the slider in a block's settings, or `Ctrl`+scroll / pinch over the block in edit mode. Kept per screen size; the percentage in the block's toolbar resets it.
- **Wall screen** — Settings → General → Wall screen copies a link like `/?board=home&kiosk&rotate=60`. A double-click in the top-left corner brings the top bar back.

## Connections

**Settings → Connections** links Specula to your services once; any **Service** block can then show them. Each connection is tested before it's saved, its key or password is stored encrypted on the server and never sent to a browser.

| Group | Services | Buttons (examples) |
| --- | --- | --- |
| Downloads | qBittorrent, Transmission, Deluge, SABnzbd, NZBGet, aria2, slskd | Pause / resume one or all, turtle mode, speed limit, pause for a while |
| Media management | Sonarr, Radarr, Lidarr, Readarr, Prowlarr, Seerr, Bazarr, autobrr, Tdarr, Unmanic, FileFlows, Maintainerr | Search one or all missing, rescan, back up, approve / decline, sync indexers |
| Media servers | Jellyfin, Emby, Plex, Audiobookshelf, Komga, Tube Archivist, Stash, RomM, xTeVe | Pause / stop a stream, send a message to the screen, scan libraries |
| Network | Pi-hole, AdGuard Home, Technitium, UniFi, OPNsense, pfSense, Caddy, Gluetun, Tailscale, Cloudflare Tunnels, authentik, Nginx Proxy Manager, CrowdSec, Syncthing relay | Pause blocking, update block lists, restart DNS, restart a device, power-cycle a PoE port, guest Wi-Fi vouchers, reconnect the VPN |
| Smart home | Home Assistant, Frigate | Switches, automations, scenes, thermostat, media player, numbers and options |
| Monitoring | Uptime Kuma, Glances, Beszel, Dash., Netdata, Prometheus, Scrutiny, Healthchecks, Gatus, Wazuh, Umami, Speedtest Tracker, PeaNUT | Run a speed test, pause a check |
| Apps | Immich, Nextcloud, Paperless-ngx, Mealie, Tandoor, Karakeep, Linkwarden, Miniflux, FreshRSS, Trilium, Homebox, Spoolman, llama.cpp, Gotify, ntfy, Gitea / Forgejo, Vikunja, Firefly III, changedetection.io, Syncthing | Immich jobs, send a notification, mark as read / done, rescan a folder |
| Infrastructure | Proxmox VE, Proxmox Backup Server, TrueNAS, Synology, Unraid, openmediavault, Kubernetes, Docker, Portainer, Arcane, Komodo, Coolify, What's Up Docker, Duplicati, Traefik | Start / stop / restart containers, stacks, VMs; snapshots, scrubs, backups, image updates |

92 services in all. Buttons are for the signed-in admin only. Those that switch something off or on ask for a second click; those that need a value (a speed limit, a temperature, a message) ask for it in a small dialog. They need rights you give on purpose (a proxy that allows them, a Proxmox role); nothing deletes your data. A block shows its data to visitors only if you turn that on. Setup per service (where to find the key, which rights it needs, the Docker socket proxy): the [Connections chapter](docs/fundus/specula/specula-connections.md).

## Music

**Navidrome / Subsonic** is a full player inside the dashboard: search, albums, playlists, recently played and random; play, shuffle, repeat, seek, stop. Media keys and the phone's lock screen work, plays are scrobbled, and playback continues while you switch boards or edit. Audio and covers stream through Specula, so it also works when Navidrome is only reachable inside your network; the bitrate can be lowered for mobile data. Sign in with a username and password or an OpenSubsonic API key — stored encrypted on the server, never sent to the browser. By default only you can play; **Let visitors play music** opens it up.

**Spotify, YouTube / YouTube Music, Deezer** — paste a share link and the block shows the service's own player. Their limits: Spotify plays full songs only when you're signed in to spotify.com in the same browser; Deezer's embed plays 30-second previews of songs; YouTube Music can't be embedded, so its playlists play in the YouTube player (privacy-enhanced `youtube-nocookie.com`).

## Moving from another dashboard

Settings → Backup → **Import from another dashboard** reads:

- **Homepage** — `services.yaml` and `bookmarks.yaml`
- **Dashy** — `conf.yml` (sections and pages)
- **Homer** — `config.yml`

Groups become app groups on a new board, with names, links, descriptions and the way links open. Icons from dashboard-icons (`name.png`, `hl-name`) and selfh.st (`sh-name`) carry over; others fall back to the site's favicon. Service widgets and API integrations of those dashboards have no equivalent and are left out.

## Data and backups

Everything lives in the data folder (`./data` next to `docker.yaml`):

| | |
| --- | --- |
| `dashboard.json` | Boards, blocks and settings. Written atomically; a damaged file is replaced by the newest valid backup |
| `backups/` | The last 20 versions, one every five minutes while you edit |
| `auth.json` | scrypt password hash and the session key (mode 600) |
| `secrets.json` | Connections, music logins and weather keys, AES-256-GCM encrypted (mode 600). Not part of exports |
| `icons/` | Uploaded icons, named by content hash |

Settings → Backup exports and restores everything as one `.json` file. To move to another machine, copy the data folder.

## Security

Details, and how to report a vulnerability: [SECURITY.md](SECURITY.md). In short:

- scrypt password hashes, HMAC-signed `HttpOnly` cookies, revocable everywhere; a one-time setup code so nobody who merely reaches the page can claim it; escalating lock-out after wrong passwords.
- Same-origin JSON and Fetch Metadata checks on every change; per-request CSP nonces with `strict-dynamic`; API answers sandboxed.
- The server only contacts addresses saved in the dashboard, with size limits on everything it reads and no redirects to other schemes. Connection keys never leave the server, are only reused for the same host, and never follow a redirect. `javascript:`/`data:` links are refused everywhere.
- Uploads are checked by their bytes; SVGs are served sandboxed. Markdown never renders HTML.

## Development

Node.js 22 (24 works too):

```bash
npm install            # also turns on the Trivy check before pushing (see Publishing)
npm run dev            # http://localhost:3000, data in ./data
npm run check          # TypeScript
npm run build          # production build (standalone, static files copied next to it)
npm start              # runs that build; DATA_DIR and PORT as needed
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

Built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Radix UI, react-grid-layout, dnd-kit, zod and zustand. Fonts are bundled; nothing is loaded from Google.

## Publishing

Before anything is pushed, a git hook runs [Trivy](https://trivy.dev) on what is about to go out (dependencies, secrets, the Dockerfile) and on every line the pushed commits add (secrets), and stops the push on a HIGH or CRITICAL finding; `npm install` turns it on, and it needs Trivy installed (`sh scripts/install-trivy.sh` on Linux and macOS installs the pinned version CI uses, checked against its SHA-256; with VS Code as a Flatpak use `sh scripts/install-trivy.sh ~/.local/bin`). Findings that don't apply go into [`.trivyignore`](.trivyignore), each with its reason.

Every push to `main` then runs the checks (type check and build on Node 22 and 24, dependency audit, Trivy on the repository and on the built image, and the image started with `docker.yaml`: it must answer, run as 1000 and not as root, own its data, have no shell or package manager, and pass a sign-in and save). Only if all of them pass is `astaldoo/specula` pushed to Docker Hub for amd64 and arm64: `latest` and the minor version, plus the version from `package.json` the first time that version is published. The image is rebuilt every Monday so base-image fixes arrive without a release. A tag `v<version>` publishes that version again. Pushes that change only Markdown files build nothing.

The workflow needs the repository secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a Docker Hub access token with _Read & Write_).

## License

[MIT](LICENSE). Icons shown in the picker come from [selfh.st/icons](https://selfh.st/icons/) (CC BY 4.0) and [dashboard-icons](https://github.com/homarr-labs/dashboard-icons) and are loaded from their CDNs, not bundled.
