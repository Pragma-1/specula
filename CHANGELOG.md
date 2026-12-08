# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
