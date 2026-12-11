---
title: "Specula"
---

**Specula** is a self-hosted dashboard for every service in the homelab, built and changed right in the browser. No YAML, no restarts — click **Edit**, drag blocks around, and every change is saved and shows up live in every open tab.

![Specula with app groups, search, clock, weather, server resources, music, releases, bookmarks, a checklist and a calendar](/media/specula-board-dark.webp)

## At a glance

| | |
| --- | --- |
| Image | `astaldoo/specula:latest` (Docker Hub), amd64 and arm64 |
| Source | [github.com/Pragma-1/Specula](https://github.com/Pragma-1/Specula) |
| Port in the container | `3000` — the host port is `SPECULA_PORT` in `.env` |
| Data | `./data` next to `docker.yaml`; no database |
| Sign-in | One admin password; visitors can look, only the admin can change things |
| Looks like Fundus | Same greys, typeface, top bar and light/dark switch |

## What it can do

- **Blocks** for apps and app groups with online dots, search, clock with world times, calendar, weather, server resources, RSS, notes, a checklist, music (Navidrome, Spotify, YouTube, Deezer) and embedded pages.
- **Connected services:** downloads (qBittorrent, Transmission, Deluge, SABnzbd, NZBGet), Sonarr, Radarr, Lidarr, Readarr, Prowlarr, Seerr, Jellyfin, Emby, Plex, Pi-hole, AdGuard Home, Proxmox, TrueNAS, Docker and Traefik, with buttons for pausing, approving and more.
- **Edit in place:** move, resize from any corner, duplicate, remove (with undo), copy or move blocks and apps to other boards. The board grows in every direction; desktop, tablet and phone each keep their own layout.
- **Quick launch** with `Ctrl+K`: every app on every board, typed addresses, search shortcuts such as `!yt` and web search.
- **Fits any screen:** scales up automatically on big displays, each block can zoom its content, and a wall-screen mode hides everything but the board.
- **Looks:** 30 presets and 27 fonts, plus accent colour, background and more.
- **Moving in is easy:** imports Homepage, Dashy and Homer configurations.

## Chapters

1. [[specula-installation|Installation]] — `docker.yaml`, `.env`, first sign-in, reverse proxy
2. [[specula-layout|Editing the board]] — edit mode, boards, grid, layouts per screen size
3. [[specula-modules|Blocks]] — every block and its options
4. [[specula-connections|Connections]] — your services in blocks: downloads, *arr, media servers, DNS, Proxmox, TrueNAS, Docker
5. [[specula-music|Music]] — Navidrome player and embeds
6. [[specula-search|Search and quick launch]] — search shortcuts, ways to open apps
7. [[specula-security|Sign-in and security]] — password, private mode, what visitors see
8. [[specula-themes|Look, size and wall screens]] — presets, scaling, module zoom, kiosk
9. [[specula-troubleshooting|Troubleshooting]] — when something doesn't work
10. [[specula-updates-and-backups|Updates, backups and moving]] — updating, restoring, importing

::: tip Shortest way in
Install it (chapter 1), click **Edit**, then **Add block → App group**. Everything else can be discovered from there — double-click any block in edit mode for its settings.
:::
