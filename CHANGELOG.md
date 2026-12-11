# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Home Assistant entities are picked from a list in the block settings instead of typed: search by name or ID, filter by type, tick. **Edit as text** keeps the one-per-line list for pasting.

### Changed

- A Home Assistant block can show 50 entities (was 40).

## [2.0.0] — 2026-12-11

Connections to 92 self-hosted services: their data in Service blocks and buttons to control them. Updating from 1.0 needs nothing; boards, settings and backups carry over.

### Added

- **Connections** (Settings → Connections) and the **Service** block: data and buttons from 31 services. qBittorrent, Transmission, Deluge, SABnzbd and NZBGet (downloads; pause and resume one or all), Sonarr, Radarr, Lidarr and Readarr (upcoming, queue, missing; RSS sync, search missing), Prowlarr (indexers; test all), Seerr/Overseerr/Jellyseerr (requests; approve, decline), Jellyfin, Emby and Plex (now playing, library), Pi-hole 6 and AdGuard Home (blocking, queries; pause 5/30 min), Proxmox VE (nodes, storage, guests), TrueNAS 24.10+ (system, pools, alerts; over its WebSocket API), Docker (containers, through a socket proxy) and Traefik (routers).
- 11 more services: **Home Assistant** (the entities you list; turn on/off, run automations, scripts and scenes, press buttons, open/close covers, lock/unlock), **UniFi Network** 9.0+ (devices, clients, firmware updates; restart a device), **Uptime Kuma** (monitors of a status page, uptime, incident), **Immich** (server statistics; album slideshow), **Nextcloud** (server info), **Glances**, **Beszel**, **Dash.** (CPU, memory, disks, temperatures), **Speedtest Tracker** (latest result; run a test), **What's Up Docker** (image updates) and **PeaNUT** (UPS).
- Power buttons: start, stop, restart and unpause **Docker** containers; start, shut down, reboot, stop and resume **Proxmox** VMs and containers.
- Views can have settings of their own in the block (Home Assistant entities, Uptime Kuma status page, UniFi site, Immich album), checked as you type.
- **Calendar**: Sonarr, Radarr, Lidarr and Readarr releases and iCal calendars (recurring events, time zones, Outlook's zone names) on the days; click a day for its entries.
- **Releases** block: the newest version of projects on GitHub, GitLab, Codeberg and Docker Hub, new ones marked.
- 61 more services, 92 in all. Media and downloads: aria2, slskd, Bazarr, autobrr, Tdarr, Unmanic, FileFlows, Maintainerr, Audiobookshelf, Komga, Tube Archivist, Stash, RomM, xTeVe. Network: OPNsense, pfSense, Technitium, Caddy, Gluetun, Syncthing relay, Tailscale, Cloudflare Tunnels, authentik, Nginx Proxy Manager, CrowdSec. Monitoring: Netdata, Prometheus (targets, alerts, any query), Scrutiny, Healthchecks, Gatus, Wazuh, Umami, Frigate. Infrastructure: Synology, Unraid, openmediavault, Kubernetes, Coolify, Portainer, Arcane, Komodo, Proxmox Backup Server, Duplicati. Apps: Gotify, ntfy, Paperless-ngx, Mealie, Tandoor, Karakeep, Linkwarden, Miniflux, FreshRSS, Trilium, Homebox, Spoolman, llama.cpp, Gitea/Forgejo, Vikunja, Firefly III, changedetection.io, Syncthing.
- More buttons on the services Specula already had: turtle mode and speed limits for downloads, pause for a while (SABnzbd, NZBGet), search one missing item, rescan and back up (*arr), sync indexers (Prowlarr), pause/stop a stream and send a message to the screen, scan libraries (Jellyfin, Emby, Plex), update block lists and restart DNS (Pi-hole), update filters (AdGuard), Proxmox snapshots, TrueNAS scrubs, snapshots and tasks, What's Up Docker updates, Immich jobs, UniFi PoE power cycle and guest Wi-Fi vouchers, Home Assistant thermostats, media players, numbers and options.
- Buttons that need a value (a limit, minutes, a temperature, a message, an option) ask for it in a small dialog, with the allowed range.
- **Webhook button** block: one button for n8n, Home Assistant, Node-RED or any address, with an encrypted secret header.
- Every connection is tested before it's saved; keys and passwords are stored encrypted and never sent to a browser. Buttons are for the signed-in admin only; those that switch something off or on ask for a second click. Visitors see a block's data only if the block allows it.

### Security

- Visitors no longer receive addresses that can carry a secret: calendar iCal links, RSS feed addresses and webhook addresses stay on the server. RSS errors shown to visitors no longer name the feed.
- A saved Navidrome password or API key is no longer reused when the server address changes to another host; it has to be typed again.

## [1.0.0] — 2026-12-08

The first release of Specula: a self-hosted dashboard you arrange in the browser.

### Look

- The look of the wiki [Fundus](https://github.com/Pragma-1/Fundus): neutral greys, Inter, black-and-white buttons, 0.75 rem corners, a slim top bar with the logo, the boards as tabs and the actions on the right.
- 30 presets in four groups. **Neutral** (black and white) is the default; **Slate** is the same with a blue accent. The top bar can be tinted per theme.
- 27 self-hosted fonts, a layered background (base colour, image, gradient), block opacity and custom CSS.

### Dashboard

- Boards with blocks for apps and app groups (with status dots), search, clock, calendar, weather (Open-Meteo, OpenWeatherMap, WeatherAPI.com, Google, Apple), server resources, RSS, notes, a checklist, music (Navidrome player; Spotify, YouTube and Deezer embeds) and embedded pages.
- Status lights show the last known state as soon as the page opens, and each one updates the moment its own check is done; one slow or unreachable app no longer holds the others back (a check gives up after 5 s).
- Editing in place on a fine grid that grows in every direction, with separate layouts for desktop, tablet and phone, live sync between tabs and automatic backups.
- Quick launch (`Ctrl/⌘+K`) with search shortcuts, wall-screen mode, automatic scaling for large screens, content zoom per block.
- Import from Homepage, Dashy and Homer. **Restore from file** also takes backup files of the older format (versions 1 to 3) and converts them.

### Security and operations

- The image is built from scratch: Node.js, the few libraries it needs and Specula — no shell, no BusyBox, no package manager. It starts as root only to give the data folder (`/data`) to `PUID:PGID`, then drops root for good; `PUID`/`PGID` 0 are refused.
- `docker.yaml` with `.env`: hardened by default (`no-new-privileges`, all capabilities dropped but the five the start needs, read-only file system). `/api/healthz` for the container's health check and uptime monitors. The setup code is printed when the server starts.
- [Trivy](https://trivy.dev) checks every push (a git hook, turned on by `npm install`) and every CI run, on the repository and on the built image; the image is also started and checked from outside before it is published. Images for amd64 and arm64, rebuilt every Monday with the base image's fixes.
