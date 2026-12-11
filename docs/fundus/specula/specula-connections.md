---
title: "Connections: your services in blocks"
---

![Service blocks for qBittorrent, Sonarr, Seerr, Pi-hole, Proxmox, TrueNAS, Jellyfin and Docker](/media/specula-services-dark.webp)

A **connection** links Specula to one of your services with its address and its key or login. Any **Service** block can then show what that service is doing, and give you buttons for the everyday things: pause a download, approve a request, switch a light, restart a container. Sonarr, Radarr, Lidarr and Readarr connections can also put their releases into the **Calendar** block.

## Add a connection

1. Click **Edit**, then the gear: **Settings → Connections → Add connection**.
2. Pick the service, enter its **address as the Specula server reaches it** (often an internal IP and port) and the key or login.
3. **Test only** tries it; **Test and add** saves it. A connection is only saved once the test passed, and the result names what was found (e.g. *qBittorrent v5.1.2*).

![Adding a qBittorrent connection: the test shows the version](/media/specula-connection-form.webp)

To show it: **Add block → Service**, pick the connection and what to show. The block's title is set to the connection's name; you can change it.

::: info Self-signed certificates
Proxmox, TrueNAS and most NAS systems use their own certificate. For an `https://` address the form offers **Accept self-signed certificates**: the connection stays encrypted, but the certificate isn't checked. Only use it inside your own network.
:::

## Services, what they show, and their buttons

Buttons in **bold** ask for a second click before they run; buttons with “…” or a value ask for it in a small dialog first. Views marked *admin only* are never shown to visitors.

### Downloads

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| qBittorrent | Username (optional), Password (optional) | Downloads | Pause, Resume, Pause all, Resume all, Turtle mode, Speed limit |
| Transmission | Username (optional), Password (optional) | Downloads | Pause, Resume, Pause all, Resume all, Turtle mode, Speed limit |
| Deluge | Web UI password | Downloads | Pause, Resume, Pause all, Resume all, Speed limit |
| SABnzbd | API key | Downloads | Pause, Resume, Pause all, Resume all, Pause for…, Speed limit |
| NZBGet | Username, Password | Downloads | Pause, Resume, Pause all, Resume all, Pause for…, Speed limit |
| aria2 | RPC secret (optional) | Downloads | Pause, Resume, Pause all, Resume all |
| slskd | API key | Downloads | – |

### Media management

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Sonarr | API key | Upcoming episodes; Download queue; Missing episodes | RSS sync, **Search missing**, Search (one item), **Refresh and rescan**, Back up now |
| Radarr | API key | Upcoming movies; Download queue; Missing movies | RSS sync, **Search missing**, Search (one item), **Refresh and rescan**, Back up now |
| Lidarr | API key | Upcoming albums; Download queue; Missing albums | RSS sync, **Search missing**, Search (one item), **Refresh and rescan**, Back up now |
| Readarr | API key | Upcoming books; Download queue; Missing books | RSS sync, **Search missing**, Search (one item), **Refresh and rescan**, Back up now |
| Prowlarr | API key | Indexers | Test all indexers, Sync to apps, Back up now |
| Seerr (Overseerr, Jellyseerr) | API key | Requests waiting for approval; Latest requests | Approve, **Decline** |
| Bazarr | API key | Missing subtitles | – |
| autobrr | API key | Releases and IRC | – |
| Tdarr | API key (optional) | Queue and savings | – |
| Unmanic | none | Workers and queue | – |
| FileFlows | Access token (optional) | Queue | – |
| Maintainerr | none | Collections | – |

### Media servers

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Jellyfin | API key | Now playing; Library | Pause, Resume, **Stop playback**, Send a message, **Scan libraries** |
| Emby | API key | Now playing; Library | Pause, Resume, **Stop playback**, Send a message, **Scan libraries** |
| Plex | Plex token | Now playing; Library | **Stop playback**, **Scan libraries** |
| Tube Archivist | API token | Videos and downloads | – |
| Audiobookshelf | API token | Libraries; Listening now | – |
| Komga | API key | Libraries, series, books; Newest books | – |
| Stash | API key (optional) | Library | – |
| RomM | Username, Password | Library | – |
| xTeVe | Username (optional), Password (optional) | Streams | – |

### Network

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Pi-hole | App password (optional) | Blocking and queries | Pause 5 min, Pause 30 min, Turn blocking on, **Update the lists**, **Restart DNS** |
| AdGuard Home | Username, Password | Protection and queries | Pause 5 min, Pause 30 min, Turn blocking on, Update the filters |
| UniFi Network | API key | Devices and clients; Devices; Clients; PoE ports; Guest Wi-Fi vouchers *(admin only)* | **Restart a device**, **Power cycle (PoE port)**, New voucher, **Delete voucher** |
| OPNsense | API key, API secret | System and gateways | – |
| pfSense | API key | System and gateways | – |
| Technitium DNS | API token | Blocking and queries | Pause blocking (minutes), Turn blocking on |
| Caddy | none | Reverse proxy upstreams | – |
| Gluetun | API key (optional) | VPN status and public IP | **Reconnect VPN** |
| Syncthing relay | none | Relay status | – |
| Tailscale | API access token | Devices | – |
| Cloudflare Tunnels | API token, Account ID | Tunnels | – |
| authentik | API token | Users and failed logins | – |
| Nginx Proxy Manager | Email, Password | Proxy hosts and certificates | – |
| CrowdSec | Bouncer key | Active decisions | – |

### Smart home

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Home Assistant | Long-lived access token | Entities (states, switches, automations, scenes) | **Turn on / off, Run, Press, Open / close, Lock / unlock, Set temperature**, Play / pause, Next, Volume, Set value, Choose |
| Frigate | Username (optional), Password (optional) | Cameras; Latest events | – |

### Monitoring

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Uptime Kuma | none | Monitors of a status page | – |
| Glances | Username (optional), Password (optional) | CPU, memory, disks, sensors | – |
| Beszel | Email, Password | Systems | – |
| Dash. | none | CPU, memory, storage | – |
| Speedtest Tracker | API token | Latest result | **Run a test** |
| PeaNUT (UPS) | Username (optional), Password (optional) | UPS status | – |
| Netdata | none | Alerts | – |
| Prometheus | Username (optional), Password (optional) | Targets; Firing alerts; A query | – |
| Scrutiny | none | Disks | – |
| Healthchecks | API key | Checks | **Pause**, Resume |
| Gatus | none | Endpoints | – |
| Wazuh | Username, Password | Agents | – |
| Umami | Username, Password | Websites today | – |

### Apps

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Immich | API key | Server statistics; Album slideshow; Jobs (thumbnails, faces, smart search…) | Run for missing, Pause, Resume (jobs) |
| Nextcloud | Admin username, App password | Server status | – |
| Gotify | Client token (to read), App token (to send) (optional) | Messages | Send a message |
| ntfy | Access token (optional), Username (optional), Password (optional) | Messages of a topic | Send a message |
| Paperless-ngx | API token | Inbox and newest documents | – |
| Mealie | API token | Today's meal plan; Statistics | – |
| Tandoor | API token | Today's meal plan | – |
| Karakeep | API key | Newest bookmarks | – |
| Linkwarden | Access token | Newest links | – |
| Miniflux | API key | Unread entries | Mark as read |
| Trilium | ETAPI token | Recently changed notes | – |
| Homebox | Email, Password | Inventory | – |
| Spoolman | none | Spools | – |
| llama.cpp server | API key (optional) | Model and slots | – |
| Gitea / Forgejo | Access token | Unread notifications | Mark as read |
| Vikunja | API token | Open tasks | Done |
| Firefly III | Personal access token | This month | – |
| FreshRSS | Username, API password | Unread | – |
| changedetection.io | API key | Changed watches | Check now |
| Syncthing | API key | Folders and devices | Rescan |

### Infrastructure

| Service | Credentials | Shows | Buttons |
| --- | --- | --- | --- |
| Proxmox VE | Token ID, Secret | Nodes and storage; Virtual machines and containers | **Start, Shut down, Reboot, Stop (hard), Resume, Take a snapshot** |
| TrueNAS | Username, API key | System, pools and alerts; Pools (scrub, snapshot); Cloud sync, replication and snapshot tasks | **Scrub now, Take a snapshot, Run now** (tasks) |
| Docker | Username (optional), Password (optional) | Containers | **Start, Stop, Restart, Unpause** |
| Traefik | Username (optional), Password (optional) | Routers | – |
| What's Up Docker | Username (optional), Password (optional) | Image updates | Check now, **Update** |
| Synology DSM | Username, Password | System and volumes | – |
| Unraid | API key | Array, CPU, memory | – |
| openmediavault | Username, Password | System and file systems | – |
| Kubernetes | Bearer token | Nodes; Pods that aren't running | – |
| Coolify | API token | Applications | **Start, Stop, Restart** |
| Portainer | Access token | Stacks | **Start, Stop** (stacks) |
| Arcane | API key | Projects (compose stacks); Containers | **Start, Stop, Restart, Redeploy** |
| Komodo | API key (K-…), API secret (S-…) | Stacks; Servers | **Start, Stop, Restart, Redeploy** |
| Proxmox Backup Server | Token ID, Secret | Datastores and last backups | – |
| Duplicati | UI password | Backups | **Back up now** |

## Where to find the key
- **qBittorrent** (e.g. `http://10.0.0.5:8080`): The Web UI login (Tools → Options → Web UI). Leave both empty if the Web UI skips the login for Specula's address. qBittorrent bans an address after a few wrong passwords, so Specula waits a minute after a failed login.
- **Transmission** (e.g. `http://10.0.0.5:9091`): The RPC login from settings.json (rpc-username, rpc-password), if authentication is on. The address is the web interface's; /transmission/rpc is added.
- **Deluge** (e.g. `http://10.0.0.5:8112`): The password of Deluge's web interface (default: deluge). Specula connects the web interface to its first daemon if it isn't connected yet.
- **SABnzbd** (e.g. `http://10.0.0.5:8080`): Config → General → Security → API Key (the full key, not the NZB key).
- **NZBGet** (e.g. `http://10.0.0.5:6789`): Settings → Security: ControlUsername and ControlPassword (or the restricted user, which can also pause and resume).
- **Sonarr** (e.g. `http://10.0.0.5:8989`): Settings → General → Security → API Key.
- **Radarr** (e.g. `http://10.0.0.5:7878`): Settings → General → Security → API Key.
- **Lidarr** (e.g. `http://10.0.0.5:8686`): Settings → General → Security → API Key.
- **Readarr** (e.g. `http://10.0.0.5:8787`): Settings → General → Security → API Key.
- **Prowlarr** (e.g. `http://10.0.0.5:9696`): Settings → General → Security → API Key.
- **Seerr (Overseerr, Jellyseerr)** (e.g. `http://10.0.0.5:5055`): Settings → General → API Key. Approving and declining act as the admin who owns the key.
- **Jellyfin** (e.g. `http://10.0.0.5:8096`): Dashboard → API Keys → +. An API key sees every user's sessions.
- **Emby** (e.g. `http://10.0.0.5:8096`): Settings → Advanced → API Keys → New API Key.
- **Plex** (e.g. `http://10.0.0.5:32400`): The X-Plex-Token of the server owner: open any item in Plex Web → ⋯ → Get Info → View XML; the token is at the end of that address.
- **Pi-hole** (e.g. `http://10.0.0.53`): Pi-hole 6: Settings → Web interface / API → Configure app password (works with two-factor login too). Leave empty if Pi-hole has no password. Pi-hole 5 isn't supported. For “Update the lists” and “Restart DNS” with an app password, turn on “Permit destructive actions via API” (Settings → Web interface / API, expert mode).
- **AdGuard Home** (e.g. `http://10.0.0.53:3000`): The login of AdGuard Home's web interface.
- **Proxmox VE** (e.g. `https://10.0.0.2:8006`): Datacenter → Permissions → API Tokens → Add. To view, give the token (or its user) the role PVEAuditor on /; for the start, shut down and reboot buttons also PVEVMUser (or a role with VM.PowerMgmt). Proxmox uses its own certificate: turn on “Accept self-signed certificates” unless it has a trusted one.
- **TrueNAS** (e.g. `https://10.0.0.3`): TrueNAS 24.10 or newer (SCALE / Community Edition): user menu → My API Keys → Add, for the user named here. Only https:// works: TrueNAS revokes a key that was sent unencrypted.
- **Docker** (e.g. `http://docker-socket-proxy:2375`): The address of a Docker socket proxy (e.g. linuxserver/socket-proxy with CONTAINERS=1; for the start/stop/restart buttons also ALLOW_START=1, ALLOW_STOP=1, ALLOW_RESTARTS=1, ALLOW_UNPAUSE=1), never the Docker socket itself. Login only if your proxy asks for one.
- **Traefik** (e.g. `http://10.0.0.4:8080`): The address where Traefik's API is served (api.insecure on port 8080, or the dashboard router). Login only if the router uses basic auth.
- **Home Assistant** (e.g. `http://10.0.0.6:8123`): Your profile (bottom left) → Security → Long-lived access tokens → Create token. The token acts as that user.
- **UniFi Network** (e.g. `https://10.0.0.1`): UniFi Network 9 or newer (UniFi OS console, UniFi OS Server or a self-hosted controller): Settings → Control Plane → Integrations → Create API key. The key has the rights of the account that created it; reading is enough. Turn on “Accept self-signed certificates” unless the console has a trusted one.
- **Uptime Kuma** (e.g. `http://10.0.0.5:3001`): No key: Specula reads a published status page (Status Pages → the page must be published). Enter its slug in the block, e.g. “homelab” for /status/homelab.
- **Immich** (e.g. `http://10.0.0.7:2283`): Account settings → API keys → New API key. Server statistics need an admin's key with server.statistics; the slideshow needs album.read and asset.view; jobs need an admin's key with job.read and job.create.
- **Nextcloud** (e.g. `https://cloud.example.com`): An admin's app password: Personal settings → Security → Devices & sessions → Create new app password. Needs the Server info app (installed by default).
- **Glances** (e.g. `http://10.0.0.5:61208`): Glances in web server mode (glances -w), version 3 or 4. Login only if you started it with --password.
- **Beszel** (e.g. `http://10.0.0.5:8090`): The login of Beszel's web interface (a user that sees the systems, or the PocketBase superuser).
- **Dash.** (e.g. `http://10.0.0.5:3001`): No key: Dash.'s API is open on its port.
- **Speedtest Tracker** (e.g. `http://10.0.0.5:8080`): Speedtest Tracker 1.x: your profile → API tokens (/admin/api-tokens), with “Read results” (and “Run speedtest” for the button).
- **What's Up Docker** (e.g. `http://10.0.0.5:3000`): Login only if WUD's basic authentication is on.
- **PeaNUT (UPS)** (e.g. `http://10.0.0.5:8080`): PeaNUT, the web front end of a NUT server. Login only if PeaNUT's authentication is on.
- **aria2** (e.g. `http://10.0.0.5:6800`): The RPC secret (rpc-secret) if aria2 runs with one. The address is the RPC port; /jsonrpc is added.
- **slskd** (e.g. `http://10.0.0.5:5030`): slskd.yml → web → authentication → api_keys: add a key (role readonly is enough to look).
- **Bazarr** (e.g. `http://10.0.0.5:6767`): Settings → General → Security → API Key.
- **autobrr** (e.g. `http://10.0.0.5:7474`): Settings → API keys → Add new.
- **Tdarr** (e.g. `http://10.0.0.5:8265`): An API key only if Tdarr's authentication is on (Tools → API keys).
- **Unmanic** (e.g. `http://10.0.0.5:8888`): No key: Unmanic's API is open.
- **FileFlows** (e.g. `http://10.0.0.5:19200`): An access token only if FileFlows has security on.
- **Maintainerr** (e.g. `http://10.0.0.5:6246`): No key: Maintainerr's API is open.
- **Tube Archivist** (e.g. `http://10.0.0.5:8000`): Settings → Integrations → API token.
- **Audiobookshelf** (e.g. `http://10.0.0.5:13378`): Settings → Users → your user → API token (or an API key under Settings → API keys).
- **Komga** (e.g. `http://10.0.0.5:25600`): Account settings → API keys → Generate (Komga 1.10 or newer).
- **Stash** (e.g. `http://10.0.0.5:9999`): Settings → Security → API key, if a login is set.
- **RomM** (e.g. `http://10.0.0.5:8080`): A RomM login.
- **xTeVe** (e.g. `http://10.0.0.5:34400`): Login only if xTeVe's authentication with API access is on.
- **OPNsense** (e.g. `https://10.0.0.1`): System → Access → Users → your API user → API keys (+). Give the user the privileges “Diagnostics: System Activity” and “System: Gateways” (or more). Turn on “Accept self-signed certificates” unless OPNsense has a trusted one.
- **pfSense** (e.g. `https://10.0.0.1`): Needs the REST API package (pfrest, API v2): System → REST API → Keys → Add. Turn on “Accept self-signed certificates” unless pfSense has a trusted one.
- **Technitium DNS** (e.g. `http://10.0.0.5:5380`): Administration → Sessions → Create Token (or your user's token).
- **Caddy** (e.g. `http://10.0.0.5:2019`): The address of Caddy's admin API (admin localhost:2019 by default: make it reachable only for Specula).
- **Gluetun** (e.g. `http://10.0.0.5:8000`): Gluetun's control server (port 8000). An API key if you set up its auth config (HTTP_CONTROL_SERVER_AUTH…).
- **Netdata** (e.g. `http://10.0.0.5:19999`): No key: Netdata's local API.
- **Prometheus** (e.g. `http://10.0.0.5:9090`): Login only if Prometheus sits behind basic authentication.
- **Scrutiny** (e.g. `http://10.0.0.5:8080`): No key: Scrutiny's web API.
- **Healthchecks** (e.g. `https://healthchecks.io`): Project → Settings → API Access → Create API key (the read-write key for the pause and resume buttons).
- **Gatus** (e.g. `http://10.0.0.5:8080`): No key: Gatus's status API (an OIDC-protected Gatus isn't supported).
- **Wazuh** (e.g. `https://10.0.0.5:55000`): A Wazuh API user (port 55000, not the dashboard login). Turn on “Accept self-signed certificates” unless the API has a trusted one.
- **Umami** (e.g. `http://10.0.0.5:3000`): An Umami login (a view-only user is enough).
- **Frigate** (e.g. `http://10.0.0.5:5000`): Port 5000 needs no login; for port 8971 enter a Frigate user.
- **Synology DSM** (e.g. `https://10.0.0.5:5001`): A DSM user without two-factor login (make one in the administrators group, or with read access to the system info). Turn on “Accept self-signed certificates” unless DSM has a trusted one.
- **Unraid** (e.g. `http://10.0.0.5`): Unraid 7.2 or newer (or the Unraid Connect plugin): Settings → Management Access → API Keys → Create, with read access to info, array and docker.
- **openmediavault** (e.g. `http://10.0.0.5`): An openmediavault web login (admin, or a user in the openmediavault-admin group).
- **Kubernetes** (e.g. `https://10.0.0.5:6443`): A service account token with get/list on nodes and pods (e.g. a ClusterRole “view” binding): kubectl create token <account>. Turn on “Accept self-signed certificates” for the cluster's own CA.
- **Coolify** (e.g. `https://coolify.example.com`): Keys & Tokens → API tokens → Create (permission read; deploy for the start/stop/restart buttons).
- **Gotify** (e.g. `http://10.0.0.5:8080`): Clients → Create client: its token reads the messages. Apps → Create application: its token sends (optional).
- **ntfy** (e.g. `https://ntfy.sh`): An access token (Account → Access tokens) or a login, if the topic is protected; nothing for open topics.
- **Paperless-ngx** (e.g. `http://10.0.0.5:8000`): Your profile (top right) → My Profile → API Auth Token.
- **Mealie** (e.g. `http://10.0.0.5:9000`): Your profile → API Tokens → Generate (Mealie 2).
- **Tandoor** (e.g. `http://10.0.0.5:8080`): Settings → API → Generate token (scope read).
- **Karakeep** (e.g. `http://10.0.0.5:3000`): Settings → API Keys → New API key.
- **Linkwarden** (e.g. `http://10.0.0.5:3000`): Settings → Access Tokens → New access token.
- **Miniflux** (e.g. `http://10.0.0.5:8080`): Settings → API keys → Create a new API key.
- **Trilium** (e.g. `http://10.0.0.5:8080`): Options → ETAPI → Create new ETAPI token.
- **Homebox** (e.g. `http://10.0.0.5:7745`): A Homebox login.
- **Spoolman** (e.g. `http://10.0.0.5:7912`): No key: Spoolman's API is open.
- **llama.cpp server** (e.g. `http://10.0.0.5:8080`): An API key only if llama-server runs with --api-key.
- **Syncthing relay** (e.g. `http://10.0.0.5:22070`): The relay's status port (22070).
- **Portainer** (e.g. `https://10.0.0.5:9443`): My account → Access tokens → Add access token. Stacks of the environment set in the block; start and stop need an admin's token.
- **Arcane** (e.g. `http://10.0.0.5:3552`): Settings → API keys → Create (arc_…). The block shows one environment: 0 is the local Docker.
- **Komodo** (e.g. `https://komodo.example.com`): Settings → Profile → API keys → New: the key (K-…) and the secret (S-…).
- **Proxmox Backup Server** (e.g. `https://10.0.0.5:8007`): Configuration → Access Control → API Token → Add (e.g. specula@pbs!dash), and give it the role Audit (DatastoreAudit is enough for the datastores) on /. Turn on “Accept self-signed certificates” unless PBS has a trusted one.
- **Duplicati** (e.g. `http://10.0.0.5:8200`): The password of Duplicati's web interface (Duplicati 2.1 or newer).
- **Tailscale** (e.g. `https://api.tailscale.com`): Admin console → Settings → Keys → Generate access token (tskey-api-…). The address stays https://api.tailscale.com.
- **Cloudflare Tunnels** (e.g. `https://api.cloudflare.com`): My Profile → API Tokens → Create token with “Cloudflare Tunnel: Read” for the account; the account ID is on the account's overview page. The address stays https://api.cloudflare.com.
- **authentik** (e.g. `https://auth.example.com`): Directory → Tokens and App passwords → Create (intent API) for a user that may read users and events.
- **Nginx Proxy Manager** (e.g. `http://10.0.0.5:81`): An NPM login (a user with view rights on proxy hosts and certificates is enough).
- **CrowdSec** (e.g. `http://10.0.0.5:8080`): cscli bouncers add specula — the key it prints (read-only access to decisions).
- **Gitea / Forgejo** (e.g. `https://git.example.com`): Settings → Applications → Generate token (scopes read:notification, read:issue, read:repository).
- **Vikunja** (e.g. `https://tasks.example.com`): Settings → API tokens → Create (tasks: read all, update for the done button).
- **Firefly III** (e.g. `http://10.0.0.5:8080`): Options → Profile → OAuth → Personal access tokens → Create new token.
- **FreshRSS** (e.g. `http://10.0.0.5:8080`): Settings → Profile → API management: set an API password (and allow the API under Settings → Authentication).
- **changedetection.io** (e.g. `http://10.0.0.5:5000`): Settings → API → API key.
- **Syncthing** (e.g. `http://10.0.0.5:8384`): Actions → Settings → General → API Key.

## Settings of a block

Some views need to know what to show; the block's settings ask for it below **Show**:

| Service | Setting | Example |
| --- | --- | --- |
| Home Assistant | **Entities** (at most 50), ticked in a list | `light.kitchen`, `climate.living_room`, `automation.good_night` |
| Uptime Kuma | **Status page slug** | `homelab` for `/status/homelab` |
| UniFi Network | **Site** (optional) | `Default`; empty = the first site |
| Immich | **Album ID** (optional) | the ID at the end of the album's address; empty = your newest photos |
| ntfy | **Topic** | `homelab` |
| Prometheus (A query) | **PromQL query** | `up`, `node_load1` |
| Kubernetes (Pods) | **Namespace** (optional) | `apps`; empty = all |
| Portainer | **Environment ID** (optional) | `1` |
| Arcane | **Environment** (optional) | `0` = the local Docker |

### Picking Home Assistant entities

The settings list every entity Home Assistant has, with its name, ID and current state. Search by name or ID (every word must match), narrow it to one type (Lights, Thermostats, Sensors…) and tick what the block should show; **Picked** shows the block's list in its order, including entities Home Assistant no longer knows. The buttons come with each entity on their own: on/off for lights, switches and fans, run for automations, scripts and scenes, open/close, lock/unlock, a temperature for thermostats, play and volume for media players, a value or an option for numbers and selects; sensors just show their state.

**Edit as text** shows the same list as entity IDs, one per line, to paste many at once. Only you (signed in) get the list; it holds the entities' names and states, never their attributes.

The field names a line that doesn't fit as you type. Specula checks every value again on the server before it uses it, and a button can only act on an entity that is in the block's own list.

**Home Assistant** shows each entity with its name and state (with its unit, e.g. *4.2 °C*). Lights, switches, fans, input booleans, sirens and humidifiers get an on/off button; automations a *Run now* button and an on/off button; scripts and scenes *Run*; buttons *Press*; covers *Open* / *Close*; locks *Lock* / *Unlock*. Sensors only show their state.

**Immich**'s slideshow changes the photo every 8 seconds and stops while the pointer is on it; the arrows step through. The photos come through Specula (with the connection's key), so the browser never needs Immich's address — and only the photos the block shows can be fetched that way.

## Buttons that ask for a value

Some buttons need a number, a text or a choice: a speed limit, how long to pause, a temperature, a message, an option. They open a small dialog with the allowed range (*From 0 to 10000 MB/s*); the button in the dialog sends it. Specula checks the value again on the server — a thermostat's temperature against its own minimum and maximum, a Home Assistant option against the entity's list — before anything reaches the service.

## Buttons that switch things off

Starting, stopping and restarting containers, stacks, VMs and devices (Docker, Proxmox, Portainer, Arcane, Komodo, Coolify, UniFi), snapshots, scrubs, updates and anything in Home Assistant ask for a **second click**: the first one turns the button into its question (*Shut down?*), and if you don't click again within 4 seconds nothing happens. These buttons, like all others, are only there for you (signed in), never for visitors.

They need rights the read-only setup didn't: the socket proxy must allow those actions, and the Proxmox token needs `VM.PowerMgmt` (both below). Without them the block still shows everything, and the button says what's missing.

### Docker through a socket proxy

Specula never talks to the Docker socket directly: whoever can use the socket controls the host. Put a socket proxy next to Specula that allows only what Specula needs, and give Specula the proxy's address:

```yaml
services:
  docker-socket-proxy:
    image: lscr.io/linuxserver/socket-proxy:latest
    environment:
      CONTAINERS: 1       # the container list
      # only for the buttons; leave them out to only look:
      ALLOW_START: 1
      ALLOW_STOP: 1
      ALLOW_RESTARTS: 1
      ALLOW_UNPAUSE: 1
      POST: 0             # no other changes: creating containers, images, volumes… stay forbidden
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    read_only: true
    tmpfs:
      - /run
    # no "ports:" — only containers on the same network can reach it
```

Run it in the same Docker network as Specula (e.g. in Specula's `docker.yaml`) and use `http://docker-socket-proxy:2375` as the address. The `ALLOW_…` switches let exactly those four actions through while `POST` stays off. Don't use `POST: 1` for this: it would also allow creating containers, which is as good as root on the host. Specula itself only sends start, stop, restart and unpause, for a container it found in the list.

### Proxmox VE token

**Datacenter → Permissions → API Tokens → Add**, for example user `specula@pve`, token ID `dashboard` (the token ID in Specula is then `specula@pve!dashboard`). With *Privilege Separation* on, give the **token** the role **PVEAuditor** on `/` (Datacenter → Permissions → Add → API Token Permission); otherwise the user's rights apply. PVEAuditor can only read.

For the power buttons, add the role **PVEVMUser** on `/vms` (all guests) or on single guests (`/vms/100`): it carries `VM.PowerMgmt`. Without it the buttons answer that the token needs it. **Take a snapshot** needs `VM.Snapshot` as well (the role PVEVMAdmin has it, or make your own role with just `VM.PowerMgmt` and `VM.Snapshot`).

## Visitors

Each Service block has **Visitors can see this**, off by default. When off, visitors see *Sign in to see this.* When on, they see the data but never the buttons, and if the service fails they only learn that it isn't answering, not why. You (signed in) always see the reason. A slideshow block shows its photos to visitors only with that switch on, too. Some views are never for visitors, whatever the switch says: UniFi guest Wi-Fi vouchers, whose codes would let anyone in.

## How the keys are protected

- Keys and passwords are stored in `secrets.json` in the data folder, **AES-256-GCM encrypted**, and never sent to a browser: the form only shows whether one is saved. Leave a field empty when editing to keep the saved value.
- When you change a connection's address to **another host**, Specula asks for the key again. A saved key never travels to a new address without you typing it.
- Specula **doesn't follow redirects** on these connections (a key would travel with them). If a service redirects, the test says where to, and you enter that address.
- Each request gives up after 10 seconds and reads at most 8 MB.
- After a failed login, Specula waits a minute before trying again. qBittorrent bans an address after a few wrong passwords, and Pi-hole hands out only a few sessions; Specula reuses its session.
- The data a block shows is fetched once per refresh, however many people look at it.
- Connections aren't part of **Export backup** (like the music logins and weather keys). After restoring on a new server, add them again and pick them in the blocks.

## When a block shows an error

| Message | Cause |
| --- | --- |
| *Pick a connection for this block.* | The block has none yet, or its connection was removed |
| *… refused the credentials* / *refused the username or password* | Wrong key or login, or the key lacks rights |
| *Connection refused* / *No answer within 10 seconds* | Wrong port or host, the service is down, or a firewall is in the way: the Specula **server** must reach the address |
| *The certificate isn't trusted* | Turn on **Accept self-signed certificates** for that connection |
| *The service redirected to …* | Use the address it redirects to (often `https://`, or with a path) |
| *That address is Radarr, not Sonarr* | The connection points at another app; pick the right service |
| *… isn't answering right now* | What visitors see when the service fails; sign in for the reason |
| *Entities: “…” isn't valid* / *Enter the status page slug* | A setting of the block is missing or doesn't fit; open its settings |
| *The socket proxy refused it: allow it with ALLOW_…=1* | The Docker proxy doesn't let that action through (see above) |
| *The token needs VM.PowerMgmt* | Give the Proxmox token PVEVMUser (see above) |

Next: [[specula-music|Music]].
