---
title: "Installation"
---

Specula is one container with one data folder. You need Docker with the Compose plugin (or Arcane, Portainer, Dockge … — anything that runs a compose file).

## Files

Put both files into an empty folder, e.g. `/opt/stacks/specula`:

```bash
mkdir -p /opt/stacks/specula && cd /opt/stacks/specula
curl -fsSLO https://raw.githubusercontent.com/Pragma-1/Specula/main/docker.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/Pragma-1/Specula/main/.env.example
```

**`docker.yaml`**

```yaml
services:
  specula:
    image: astaldoo/specula:latest
    container_name: specula
    restart: unless-stopped
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
    cap_add: [CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID]
    read_only: true
    tmpfs: ["/tmp:size=64m,mode=1777"]
    environment:
      PUID: ${PUID:-1000}
      PGID: ${PGID:-1000}
      ADMIN_PASSWORD: ${ADMIN_PASSWORD:-}
      AUTH_DISABLED: ${AUTH_DISABLED:-}
    ports:
      - "${SPECULA_PORT:-3000}:3000"
    volumes:
      - ${SPECULA_DATA:-./data}:/data
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
```

**`.env`**

```bash
# The port you open in the browser: http://<host>:<SPECULA_PORT>
SPECULA_PORT=3004
# Where the data lives on the host
SPECULA_DATA=./data
# The user Specula runs as and who owns the data folder (id -u / id -g on the host)
PUID=1000
PGID=1000
# Optional: the admin password, instead of the setup code (only read on the very first start)
ADMIN_PASSWORD=
```

::: info Why the port appears only once
`SPECULA_PORT` is the **host** port. Inside the container Specula always listens on `3000`, so `docker.yaml` maps `${SPECULA_PORT}:3000` and there is nothing else to change. Only the variables listed under `environment` reach the container.
:::

## Start

```bash
docker compose -f docker.yaml up -d
docker logs specula
```

The log shows a line like:

```text
[specula] No admin password set yet. Setup code: K7QM-2XRP
```

Open `http://<host>:<SPECULA_PORT>`, click **Edit**, enter the setup code and choose a password (at least 8 characters). The code works once. If you set `ADMIN_PASSWORD` before the first start, there is no setup code and that password is used.

**With Arcane:** create a new project, paste `docker.yaml`, add the variables from `.env` in the project's environment, deploy. The setup code is in the container's log view.

## Who can see what

- **Everyone who can open the page** sees the dashboard — including app addresses and notes.
- **Only you** (signed in) can change it.
- **Settings → General → Require sign-in to view** makes it private: visitors only see a sign-in card.

::: warning Reachable from the internet?
Then turn on **Require sign-in to view**, or put Specula behind your proxy's login. Publish it only through the proxy or tunnel and keep the port itself on the LAN — see [[specula-security|Sign-in and security]].
:::

## Reverse proxy and Cloudflare Tunnel

Point the proxy or tunnel at `http://<host>:<SPECULA_PORT>`. Nothing has to be configured inside Specula: it reads `CF-Connecting-IP`, `X-Real-IP` and `X-Forwarded-For` for the sign-in lock-out and sets the cookie `Secure` when the request came over HTTPS. Live sync uses Server-Sent Events, which work through Cloudflare and common proxies without extra settings.

## Environment

| Variable | Default | |
| --- | --- | --- |
| `SPECULA_PORT` | `3000` | Host port |
| `SPECULA_DATA` | `./data` | Data folder on the host |
| `PUID` / `PGID` | `1000` | User the server runs as and owner of the data folder. `0` (root) is refused |
| `ADMIN_PASSWORD` | – | Password on first start instead of the setup code |
| `AUTH_DISABLED` | – | `true` lets everyone edit — only behind a proxy that does the sign-in |

## What the hardening lines do

| Line | Effect |
| --- | --- |
| `no-new-privileges` | No process in the container can gain rights later |
| `cap_drop` / `cap_add` | Only the five capabilities the start needs to hand the data folder to `PUID:PGID` and switch to that user for good; the server itself then runs without any |
| `read_only` + `tmpfs /tmp` | The program files can't be changed; only the data folder and `/tmp` are writable |

If your Docker host doesn't support one of them (rare, e.g. some NAS systems), remove that line — Specula runs without it too.

The image itself holds only Node.js, the few libraries it needs and Specula: no shell, no BusyBox, no package manager. So `docker exec specula sh` doesn't work, by design; use `docker exec specula node -e "…"` for checks (see [[specula-troubleshooting|Troubleshooting]]).

## Without Docker

Node.js 22 (24 works too):

```bash
npm ci && npm run build
DATA_DIR=./data PORT=3000 npm start
```

Next: [[specula-layout|Editing the board]].
