/**
 * The services Specula can connect to: what each one needs (address and credentials), what a
 * block can show from it (views) and how often that is refreshed. Plain data, shared by the
 * settings, the blocks and the server; it holds no credentials and no server code.
 */

export const SERVICE_IDS = [
  "qbittorrent",
  "transmission",
  "deluge",
  "sabnzbd",
  "nzbget",
  "sonarr",
  "radarr",
  "lidarr",
  "readarr",
  "prowlarr",
  "seerr",
  "jellyfin",
  "emby",
  "plex",
  "pihole",
  "adguard",
  "proxmox",
  "truenas",
  "docker",
  "traefik",
  "homeassistant",
  "unifi",
  "uptimekuma",
  "immich",
  "nextcloud",
  "glances",
  "beszel",
  "dashdot",
  "speedtest",
  "wud",
  "peanut",
  "aria2",
  "slskd",
  "bazarr",
  "autobrr",
  "tdarr",
  "unmanic",
  "fileflows",
  "maintainerr",
  "tubearchivist",
  "audiobookshelf",
  "komga",
  "stash",
  "romm",
  "xteve",
  "opnsense",
  "pfsense",
  "technitium",
  "caddy",
  "gluetun",
  "netdata",
  "prometheus",
  "scrutiny",
  "healthchecks",
  "gatus",
  "wazuh",
  "umami",
  "frigate",
  "synology",
  "unraid",
  "openmediavault",
  "kubernetes",
  "coolify",
  "gotify",
  "ntfy",
  "paperless",
  "mealie",
  "tandoor",
  "karakeep",
  "linkwarden",
  "miniflux",
  "trilium",
  "homebox",
  "spoolman",
  "llamacpp",
  "syncthingrelay",
  "portainer",
  "arcane",
  "komodo",
  "pbs",
  "duplicati",
  "tailscale",
  "cloudflare",
  "authentik",
  "npm",
  "crowdsec",
  "gitea",
  "vikunja",
  "firefly",
  "freshrss",
  "changedetection",
  "syncthing",
] as const
export type ServiceId = (typeof SERVICE_IDS)[number]

export type CredentialKey = "apiKey" | "username" | "password"

export type CredentialField = {
  key: CredentialKey
  label: string
  /** Kept on the server only; the form shows whether one is saved, never the value. */
  secret: boolean
  optional?: boolean
  placeholder?: string
}

/**
 * A setting of the block for one view (which entities, which status page…). The server checks
 * every value against `pattern` before it is used; nothing else reaches the service.
 */
export type ParamDef = {
  key: string
  label: string
  /** One value, or a list (one per line in the settings). */
  list: boolean
  /** Full-match pattern, as a string so it travels to the browser too. */
  pattern: string
  placeholder?: string
  hint?: string
  optional?: boolean
  /** Most values in a list. */
  max?: number
  /** The service can list the possible values: the settings show a picker (a list only). */
  pick?: boolean
}

/** One possible value of a parameter, as the picker shows it. */
export type PickOption = { value: string; label: string; group: string; detail?: string }

/** The most options a picker gets from the server; the search runs in the browser. */
export const PICK_MAX = 10_000

export type ViewDef = {
  id: string
  label: string
  /** Seconds between refreshes. */
  interval: number
  /** Whether "Number of entries" applies. */
  limit: boolean
  params?: ParamDef[]
  /** Never shown to visitors, even when the block allows them (voucher codes, say). */
  adminOnly?: boolean
}

export type Category = "Downloads" | "Media management" | "Media servers" | "Network" | "Smart home" | "Monitoring" | "Apps" | "Infrastructure"
export const CATEGORIES: Category[] = ["Downloads", "Media management", "Media servers", "Network", "Smart home", "Monitoring", "Apps", "Infrastructure"]

export type ServiceDef = {
  id: ServiceId
  name: string
  /** selfh.st icon name (shown as sh:<icon>). */
  icon: string
  category: Category
  urlPlaceholder: string
  fields: CredentialField[]
  /** Where the user finds the key, and which rights it needs. */
  help: string
  /** Only https:// is accepted (TrueNAS revokes keys that were sent unencrypted). */
  httpsOnly?: boolean
  views: ViewDef[]
}

const API_KEY: CredentialField = { key: "apiKey", label: "API key", secret: true }
const USER_OPT: CredentialField = { key: "username", label: "Username", secret: false, optional: true }
const PASS_OPT: CredentialField = { key: "password", label: "Password", secret: true, optional: true }

const downloads: ViewDef[] = [{ id: "downloads", label: "Downloads", interval: 5, limit: true }]
const arr = (what: string): ViewDef[] => [
  { id: "upcoming", label: `Upcoming ${what}`, interval: 300, limit: true },
  { id: "queue", label: "Download queue", interval: 10, limit: true },
  { id: "missing", label: `Missing ${what}`, interval: 300, limit: true },
]
const media: ViewDef[] = [
  { id: "streams", label: "Now playing", interval: 10, limit: true },
  { id: "library", label: "Library", interval: 600, limit: false },
]

export const SERVICES: Record<ServiceId, ServiceDef> = {
  qbittorrent: {
    id: "qbittorrent",
    name: "qBittorrent",
    icon: "qbittorrent",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [USER_OPT, PASS_OPT],
    help: "The Web UI login (Tools → Options → Web UI). Leave both empty if the Web UI skips the login for Specula's address. qBittorrent bans an address after a few wrong passwords, so Specula waits a minute after a failed login.",
    views: downloads,
  },
  transmission: {
    id: "transmission",
    name: "Transmission",
    icon: "transmission",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:9091",
    fields: [USER_OPT, PASS_OPT],
    help: "The RPC login from settings.json (rpc-username, rpc-password), if authentication is on. The address is the web interface's; /transmission/rpc is added.",
    views: downloads,
  },
  deluge: {
    id: "deluge",
    name: "Deluge",
    icon: "deluge",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:8112",
    fields: [{ key: "password", label: "Web UI password", secret: true }],
    help: "The password of Deluge's web interface (default: deluge). Specula connects the web interface to its first daemon if it isn't connected yet.",
    views: downloads,
  },
  sabnzbd: {
    id: "sabnzbd",
    name: "SABnzbd",
    icon: "sabnzbd",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [API_KEY],
    help: "Config → General → Security → API Key (the full key, not the NZB key).",
    views: downloads,
  },
  nzbget: {
    id: "nzbget",
    name: "NZBGet",
    icon: "nzbget",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:6789",
    fields: [
      { key: "username", label: "Username", secret: false },
      { key: "password", label: "Password", secret: true },
    ],
    help: "Settings → Security: ControlUsername and ControlPassword (or the restricted user, which can also pause and resume).",
    views: downloads,
  },
  sonarr: {
    id: "sonarr",
    name: "Sonarr",
    icon: "sonarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:8989",
    fields: [API_KEY],
    help: "Settings → General → Security → API Key.",
    views: arr("episodes"),
  },
  radarr: {
    id: "radarr",
    name: "Radarr",
    icon: "radarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:7878",
    fields: [API_KEY],
    help: "Settings → General → Security → API Key.",
    views: arr("movies"),
  },
  lidarr: {
    id: "lidarr",
    name: "Lidarr",
    icon: "lidarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:8686",
    fields: [API_KEY],
    help: "Settings → General → Security → API Key.",
    views: arr("albums"),
  },
  readarr: {
    id: "readarr",
    name: "Readarr",
    icon: "readarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:8787",
    fields: [API_KEY],
    help: "Settings → General → Security → API Key.",
    views: arr("books"),
  },
  prowlarr: {
    id: "prowlarr",
    name: "Prowlarr",
    icon: "prowlarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:9696",
    fields: [API_KEY],
    help: "Settings → General → Security → API Key.",
    views: [{ id: "indexers", label: "Indexers", interval: 120, limit: true }],
  },
  seerr: {
    id: "seerr",
    name: "Seerr (Overseerr, Jellyseerr)",
    icon: "seerr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:5055",
    fields: [API_KEY],
    help: "Settings → General → API Key. Approving and declining act as the admin who owns the key.",
    views: [
      { id: "pending", label: "Requests waiting for approval", interval: 60, limit: true },
      { id: "requests", label: "Latest requests", interval: 60, limit: true },
    ],
  },
  jellyfin: {
    id: "jellyfin",
    name: "Jellyfin",
    icon: "jellyfin",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:8096",
    fields: [API_KEY],
    help: "Dashboard → API Keys → +. An API key sees every user's sessions.",
    views: media,
  },
  emby: {
    id: "emby",
    name: "Emby",
    icon: "emby",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:8096",
    fields: [API_KEY],
    help: "Settings → Advanced → API Keys → New API Key.",
    views: media,
  },
  plex: {
    id: "plex",
    name: "Plex",
    icon: "plex",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:32400",
    fields: [{ key: "apiKey", label: "Plex token", secret: true }],
    help: "The X-Plex-Token of the server owner: open any item in Plex Web → ⋯ → Get Info → View XML; the token is at the end of that address.",
    views: media,
  },
  pihole: {
    id: "pihole",
    name: "Pi-hole",
    icon: "pi-hole",
    category: "Network",
    urlPlaceholder: "http://10.0.0.53",
    fields: [{ key: "password", label: "App password", secret: true, optional: true }],
    help: "Pi-hole 6: Settings → Web interface / API → Configure app password (works with two-factor login too). Leave empty if Pi-hole has no password. Pi-hole 5 isn't supported. For “Update the lists” and “Restart DNS” with an app password, turn on “Permit destructive actions via API” (Settings → Web interface / API, expert mode).",
    views: [{ id: "blocking", label: "Blocking and queries", interval: 30, limit: false }],
  },
  adguard: {
    id: "adguard",
    name: "AdGuard Home",
    icon: "adguard-home",
    category: "Network",
    urlPlaceholder: "http://10.0.0.53:3000",
    fields: [
      { key: "username", label: "Username", secret: false },
      { key: "password", label: "Password", secret: true },
    ],
    help: "The login of AdGuard Home's web interface.",
    views: [{ id: "blocking", label: "Protection and queries", interval: 30, limit: false }],
  },
  proxmox: {
    id: "proxmox",
    name: "Proxmox VE",
    icon: "proxmox",
    category: "Infrastructure",
    urlPlaceholder: "https://10.0.0.2:8006",
    fields: [
      { key: "username", label: "Token ID", secret: false, placeholder: "specula@pve!dashboard" },
      { key: "apiKey", label: "Secret", secret: true },
    ],
    help: "Datacenter → Permissions → API Tokens → Add. To view, give the token (or its user) the role PVEAuditor on /; for the start, shut down and reboot buttons also PVEVMUser (or a role with VM.PowerMgmt). Proxmox uses its own certificate: turn on “Accept self-signed certificates” unless it has a trusted one.",
    views: [
      { id: "resources", label: "Nodes and storage", interval: 15, limit: false },
      { id: "guests", label: "Virtual machines and containers", interval: 15, limit: true },
    ],
  },
  truenas: {
    id: "truenas",
    name: "TrueNAS",
    icon: "truenas-scale",
    category: "Infrastructure",
    urlPlaceholder: "https://10.0.0.3",
    fields: [
      { key: "username", label: "Username", secret: false, placeholder: "truenas_admin" },
      { key: "apiKey", label: "API key", secret: true },
    ],
    help: "TrueNAS 24.10 or newer (SCALE / Community Edition): user menu → My API Keys → Add, for the user named here. Only https:// works: TrueNAS revokes a key that was sent unencrypted.",
    httpsOnly: true,
    views: [
      { id: "overview", label: "System, pools and alerts", interval: 30, limit: false },
      { id: "pools", label: "Pools (scrub, snapshot)", interval: 60, limit: false },
      { id: "tasks", label: "Cloud sync, replication and snapshot tasks", interval: 60, limit: true },
    ],
  },
  docker: {
    id: "docker",
    name: "Docker",
    icon: "docker",
    category: "Infrastructure",
    urlPlaceholder: "http://docker-socket-proxy:2375",
    fields: [USER_OPT, PASS_OPT],
    help: "The address of a Docker socket proxy (e.g. linuxserver/socket-proxy with CONTAINERS=1; for the start/stop/restart buttons also ALLOW_START=1, ALLOW_STOP=1, ALLOW_RESTARTS=1, ALLOW_UNPAUSE=1), never the Docker socket itself. Login only if your proxy asks for one.",
    views: [{ id: "containers", label: "Containers", interval: 15, limit: true }],
  },
  traefik: {
    id: "traefik",
    name: "Traefik",
    icon: "traefik",
    category: "Infrastructure",
    urlPlaceholder: "http://10.0.0.4:8080",
    fields: [USER_OPT, PASS_OPT],
    help: "The address where Traefik's API is served (api.insecure on port 8080, or the dashboard router). Login only if the router uses basic auth.",
    views: [{ id: "routers", label: "Routers", interval: 60, limit: true }],
  },
  homeassistant: {
    id: "homeassistant",
    name: "Home Assistant",
    icon: "home-assistant",
    category: "Smart home",
    urlPlaceholder: "http://10.0.0.6:8123",
    fields: [{ key: "apiKey", label: "Long-lived access token", secret: true }],
    help: "Your profile (bottom left) → Security → Long-lived access tokens → Create token. The token acts as that user.",
    views: [
      {
        id: "entities",
        label: "Entities (states, switches, automations, scenes)",
        interval: 10,
        limit: false,
        params: [
          {
            key: "entities",
            label: "Entities",
            list: true,
            max: 50,
            pick: true,
            pattern: "[a-z_]{1,40}\\.[a-z0-9_]{1,120}",
            placeholder: "light.kitchen\nswitch.server_fan\nsensor.outdoor_temperature\nautomation.good_night\nscene.movie",
            hint: "Each entity gets the buttons that fit it: on/off for lights, switches and fans, run for automations, scripts and scenes, open/close for covers, lock/unlock for locks, a temperature for thermostats, play and volume for media players. Sensors just show their state.",
          },
        ],
      },
    ],
  },
  unifi: {
    id: "unifi",
    name: "UniFi Network",
    icon: "ubiquiti-unifi",
    category: "Network",
    urlPlaceholder: "https://10.0.0.1",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "UniFi Network 9 or newer (UniFi OS console, UniFi OS Server or a self-hosted controller): Settings → Control Plane → Integrations → Create API key. The key has the rights of the account that created it; reading is enough. Turn on “Accept self-signed certificates” unless the console has a trusted one.",
    views: [
      { id: "overview", label: "Devices and clients", interval: 30, limit: false, params: [{ key: "site", label: "Site", list: false, optional: true, pattern: "[\\w .-]{1,60}", placeholder: "Default", hint: "Leave empty for the first site." }] },
      { id: "devices", label: "Devices", interval: 30, limit: true, params: [{ key: "site", label: "Site", list: false, optional: true, pattern: "[\\w .-]{1,60}", placeholder: "Default", hint: "Leave empty for the first site." }] },
      { id: "clients", label: "Clients", interval: 30, limit: true, params: [{ key: "site", label: "Site", list: false, optional: true, pattern: "[\\w .-]{1,60}", placeholder: "Default", hint: "Leave empty for the first site." }] },
      { id: "ports", label: "PoE ports", interval: 30, limit: true, params: [{ key: "site", label: "Site", list: false, optional: true, pattern: "[\\w .-]{1,60}", placeholder: "Default", hint: "Leave empty for the first site." }] },
      { id: "vouchers", label: "Guest Wi-Fi vouchers", interval: 30, limit: true, adminOnly: true, params: [{ key: "site", label: "Site", list: false, optional: true, pattern: "[\\w .-]{1,60}", placeholder: "Default", hint: "Leave empty for the first site." }] },
    ],
  },
  uptimekuma: {
    id: "uptimekuma",
    name: "Uptime Kuma",
    icon: "uptime-kuma",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:3001",
    fields: [],
    help: "No key: Specula reads a published status page (Status Pages → the page must be published). Enter its slug in the block, e.g. “homelab” for /status/homelab.",
    views: [
      {
        id: "monitors",
        label: "Monitors of a status page",
        interval: 30,
        limit: true,
        params: [{ key: "slug", label: "Status page slug", list: false, pattern: "[a-z0-9-]{1,64}", placeholder: "homelab", hint: "The last part of the status page address." }],
      },
    ],
  },
  immich: {
    id: "immich",
    name: "Immich",
    icon: "immich",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.7:2283",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Account settings → API keys → New API key. Server statistics need an admin's key with server.statistics; the slideshow needs album.read and asset.view; jobs need an admin's key with job.read and job.create.",
    views: [
      { id: "stats", label: "Server statistics", interval: 300, limit: false },
      {
        id: "album",
        label: "Album slideshow",
        interval: 600,
        limit: true,
        params: [{ key: "album", label: "Album ID", list: false, optional: true, pattern: "[0-9a-f-]{36}", placeholder: "Leave empty for the newest photos", hint: "The ID at the end of the album's address in Immich." }],
      },
      { id: "jobs", label: "Jobs (thumbnails, faces, smart search…)", interval: 20, limit: false },
    ],
  },
  nextcloud: {
    id: "nextcloud",
    name: "Nextcloud",
    icon: "nextcloud",
    category: "Apps",
    urlPlaceholder: "https://cloud.example.com",
    fields: [
      { key: "username", label: "Admin username", secret: false },
      { key: "password", label: "App password", secret: true },
    ],
    help: "An admin's app password: Personal settings → Security → Devices & sessions → Create new app password. Needs the Server info app (installed by default).",
    views: [{ id: "server", label: "Server status", interval: 60, limit: false }],
  },
  glances: {
    id: "glances",
    name: "Glances",
    icon: "glances",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:61208",
    fields: [USER_OPT, PASS_OPT],
    help: "Glances in web server mode (glances -w), version 3 or 4. Login only if you started it with --password.",
    views: [{ id: "system", label: "CPU, memory, disks, sensors", interval: 10, limit: false }],
  },
  beszel: {
    id: "beszel",
    name: "Beszel",
    icon: "beszel",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:8090",
    fields: [
      { key: "username", label: "Email", secret: false },
      { key: "password", label: "Password", secret: true },
    ],
    help: "The login of Beszel's web interface (a user that sees the systems, or the PocketBase superuser).",
    views: [{ id: "systems", label: "Systems", interval: 30, limit: true }],
  },
  dashdot: {
    id: "dashdot",
    name: "Dash.",
    icon: "dashdot",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:3001",
    fields: [],
    help: "No key: Dash.'s API is open on its port.",
    views: [{ id: "system", label: "CPU, memory, storage", interval: 10, limit: false }],
  },
  speedtest: {
    id: "speedtest",
    name: "Speedtest Tracker",
    icon: "speedtest-tracker",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Speedtest Tracker 1.x: your profile → API tokens (/admin/api-tokens), with “Read results” (and “Run speedtest” for the button).",
    views: [{ id: "latest", label: "Latest result", interval: 300, limit: false }],
  },
  wud: {
    id: "wud",
    name: "What's Up Docker",
    icon: "whats-up-docker",
    category: "Infrastructure",
    urlPlaceholder: "http://10.0.0.5:3000",
    fields: [USER_OPT, PASS_OPT],
    help: "Login only if WUD's basic authentication is on.",
    views: [{ id: "updates", label: "Image updates", interval: 300, limit: true }],
  },
  peanut: {
    id: "peanut",
    name: "PeaNUT (UPS)",
    icon: "peanut",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [USER_OPT, PASS_OPT],
    help: "PeaNUT, the web front end of a NUT server. Login only if PeaNUT's authentication is on.",
    views: [{ id: "ups", label: "UPS status", interval: 15, limit: false }],
  },
  aria2: {
    id: "aria2",
    name: "aria2",
    icon: "aria2",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:6800",
    fields: [{ key: "apiKey", label: "RPC secret", secret: true, optional: true }],
    help: "The RPC secret (rpc-secret) if aria2 runs with one. The address is the RPC port; /jsonrpc is added.",
    views: [
      { id: "downloads", label: "Downloads", interval: 5, limit: true },
    ],
  },
  slskd: {
    id: "slskd",
    name: "slskd",
    icon: "slskd",
    category: "Downloads",
    urlPlaceholder: "http://10.0.0.5:5030",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "slskd.yml → web → authentication → api_keys: add a key (role readonly is enough to look).",
    views: [
      { id: "downloads", label: "Downloads", interval: 10, limit: true },
    ],
  },
  bazarr: {
    id: "bazarr",
    name: "Bazarr",
    icon: "bazarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:6767",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Settings → General → Security → API Key.",
    views: [
      { id: "wanted", label: "Missing subtitles", interval: 300, limit: false },
    ],
  },
  autobrr: {
    id: "autobrr",
    name: "autobrr",
    icon: "autobrr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:7474",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Settings → API keys → Add new.",
    views: [
      { id: "stats", label: "Releases and IRC", interval: 60, limit: true },
    ],
  },
  tdarr: {
    id: "tdarr",
    name: "Tdarr",
    icon: "tdarr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:8265",
    fields: [{ key: "apiKey", label: "API key", secret: true, optional: true }],
    help: "An API key only if Tdarr's authentication is on (Tools → API keys).",
    views: [
      { id: "stats", label: "Queue and savings", interval: 30, limit: false },
    ],
  },
  unmanic: {
    id: "unmanic",
    name: "Unmanic",
    icon: "unmanic",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:8888",
    fields: [],
    help: "No key: Unmanic's API is open.",
    views: [
      { id: "workers", label: "Workers and queue", interval: 15, limit: true },
    ],
  },
  fileflows: {
    id: "fileflows",
    name: "FileFlows",
    icon: "fileflows",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:19200",
    fields: [{ key: "apiKey", label: "Access token", secret: true, optional: true }],
    help: "An access token only if FileFlows has security on.",
    views: [
      { id: "status", label: "Queue", interval: 15, limit: false },
    ],
  },
  maintainerr: {
    id: "maintainerr",
    name: "Maintainerr",
    icon: "maintainerr",
    category: "Media management",
    urlPlaceholder: "http://10.0.0.5:6246",
    fields: [],
    help: "No key: Maintainerr's API is open.",
    views: [
      { id: "collections", label: "Collections", interval: 300, limit: true },
    ],
  },
  tubearchivist: {
    id: "tubearchivist",
    name: "Tube Archivist",
    icon: "tube-archivist",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:8000",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Settings → Integrations → API token.",
    views: [
      { id: "stats", label: "Videos and downloads", interval: 300, limit: false },
    ],
  },
  audiobookshelf: {
    id: "audiobookshelf",
    name: "Audiobookshelf",
    icon: "audiobookshelf",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:13378",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Settings → Users → your user → API token (or an API key under Settings → API keys).",
    views: [
      { id: "libraries", label: "Libraries", interval: 300, limit: false },
      { id: "progress", label: "Listening now", interval: 60, limit: true },
    ],
  },
  komga: {
    id: "komga",
    name: "Komga",
    icon: "komga",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:25600",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Account settings → API keys → Generate (Komga 1.10 or newer).",
    views: [
      { id: "stats", label: "Libraries, series, books", interval: 300, limit: false },
      { id: "latest", label: "Newest books", interval: 300, limit: true },
    ],
  },
  stash: {
    id: "stash",
    name: "Stash",
    icon: "stash",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:9999",
    fields: [{ key: "apiKey", label: "API key", secret: true, optional: true }],
    help: "Settings → Security → API key, if a login is set.",
    views: [
      { id: "stats", label: "Library", interval: 300, limit: false },
    ],
  },
  romm: {
    id: "romm",
    name: "RomM",
    icon: "romm",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "username", label: "Username", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "A RomM login.",
    views: [
      { id: "stats", label: "Library", interval: 300, limit: false },
    ],
  },
  xteve: {
    id: "xteve",
    name: "xTeVe",
    icon: "xteve",
    category: "Media servers",
    urlPlaceholder: "http://10.0.0.5:34400",
    fields: [{ key: "username", label: "Username", secret: false, optional: true }, { key: "password", label: "Password", secret: true, optional: true }],
    help: "Login only if xTeVe's authentication with API access is on.",
    views: [
      { id: "status", label: "Streams", interval: 30, limit: false },
    ],
  },
  opnsense: {
    id: "opnsense",
    name: "OPNsense",
    icon: "opnsense",
    category: "Network",
    urlPlaceholder: "https://10.0.0.1",
    fields: [{ key: "username", label: "API key", secret: false }, { key: "password", label: "API secret", secret: true }],
    help: "System → Access → Users → your API user → API keys (+). Give the user the privileges “Diagnostics: System Activity” and “System: Gateways” (or more). Turn on “Accept self-signed certificates” unless OPNsense has a trusted one.",
    views: [
      { id: "overview", label: "System and gateways", interval: 30, limit: false },
    ],
  },
  pfsense: {
    id: "pfsense",
    name: "pfSense",
    icon: "pfsense",
    category: "Network",
    urlPlaceholder: "https://10.0.0.1",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Needs the REST API package (pfrest, API v2): System → REST API → Keys → Add. Turn on “Accept self-signed certificates” unless pfSense has a trusted one.",
    views: [
      { id: "overview", label: "System and gateways", interval: 30, limit: false },
    ],
  },
  technitium: {
    id: "technitium",
    name: "Technitium DNS",
    icon: "technitium",
    category: "Network",
    urlPlaceholder: "http://10.0.0.5:5380",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Administration → Sessions → Create Token (or your user's token).",
    views: [
      { id: "blocking", label: "Blocking and queries", interval: 30, limit: false },
    ],
  },
  caddy: {
    id: "caddy",
    name: "Caddy",
    icon: "caddy",
    category: "Network",
    urlPlaceholder: "http://10.0.0.5:2019",
    fields: [],
    help: "The address of Caddy's admin API (admin localhost:2019 by default: make it reachable only for Specula).",
    views: [
      { id: "upstreams", label: "Reverse proxy upstreams", interval: 30, limit: true },
    ],
  },
  gluetun: {
    id: "gluetun",
    name: "Gluetun",
    icon: "gluetun",
    category: "Network",
    urlPlaceholder: "http://10.0.0.5:8000",
    fields: [{ key: "apiKey", label: "API key", secret: true, optional: true }],
    help: "Gluetun's control server (port 8000). An API key if you set up its auth config (HTTP_CONTROL_SERVER_AUTH…).",
    views: [
      { id: "vpn", label: "VPN status and public IP", interval: 60, limit: false },
    ],
  },
  netdata: {
    id: "netdata",
    name: "Netdata",
    icon: "netdata",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:19999",
    fields: [],
    help: "No key: Netdata's local API.",
    views: [
      { id: "alarms", label: "Alerts", interval: 30, limit: true },
    ],
  },
  prometheus: {
    id: "prometheus",
    name: "Prometheus",
    icon: "prometheus",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:9090",
    fields: [{ key: "username", label: "Username", secret: false, optional: true }, { key: "password", label: "Password", secret: true, optional: true }],
    help: "Login only if Prometheus sits behind basic authentication.",
    views: [
      { id: "targets", label: "Targets", interval: 30, limit: true },
      { id: "alerts", label: "Firing alerts", interval: 30, limit: true },
      { id: "query", label: "A query", interval: 30, limit: true, params: [{ key: "query", label: "PromQL query", list: false, pattern: "[^\\u0000-\\u001f]{1,300}", placeholder: "up", hint: "An instant query; up to 50 results are shown with their labels." }] },
    ],
  },
  scrutiny: {
    id: "scrutiny",
    name: "Scrutiny",
    icon: "scrutiny",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [],
    help: "No key: Scrutiny's web API.",
    views: [
      { id: "disks", label: "Disks", interval: 300, limit: true },
    ],
  },
  healthchecks: {
    id: "healthchecks",
    name: "Healthchecks",
    icon: "healthchecks",
    category: "Monitoring",
    urlPlaceholder: "https://healthchecks.io",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Project → Settings → API Access → Create API key (the read-write key for the pause and resume buttons).",
    views: [
      { id: "checks", label: "Checks", interval: 60, limit: true },
    ],
  },
  gatus: {
    id: "gatus",
    name: "Gatus",
    icon: "gatus",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [],
    help: "No key: Gatus's status API (an OIDC-protected Gatus isn't supported).",
    views: [
      { id: "endpoints", label: "Endpoints", interval: 60, limit: true },
    ],
  },
  wazuh: {
    id: "wazuh",
    name: "Wazuh",
    icon: "wazuh",
    category: "Monitoring",
    urlPlaceholder: "https://10.0.0.5:55000",
    fields: [{ key: "username", label: "Username", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "A Wazuh API user (port 55000, not the dashboard login). Turn on “Accept self-signed certificates” unless the API has a trusted one.",
    views: [
      { id: "agents", label: "Agents", interval: 60, limit: true },
    ],
  },
  umami: {
    id: "umami",
    name: "Umami",
    icon: "umami",
    category: "Monitoring",
    urlPlaceholder: "http://10.0.0.5:3000",
    fields: [{ key: "username", label: "Username", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "An Umami login (a view-only user is enough).",
    views: [
      { id: "websites", label: "Websites today", interval: 300, limit: true },
    ],
  },
  frigate: {
    id: "frigate",
    name: "Frigate",
    icon: "frigate",
    category: "Smart home",
    urlPlaceholder: "http://10.0.0.5:5000",
    fields: [{ key: "username", label: "Username", secret: false, optional: true }, { key: "password", label: "Password", secret: true, optional: true }],
    help: "Port 5000 needs no login; for port 8971 enter a Frigate user.",
    views: [
      { id: "cameras", label: "Cameras", interval: 30, limit: true },
      { id: "events", label: "Latest events", interval: 60, limit: true },
    ],
  },
  synology: {
    id: "synology",
    name: "Synology DSM",
    icon: "synology",
    category: "Infrastructure",
    urlPlaceholder: "https://10.0.0.5:5001",
    fields: [{ key: "username", label: "Username", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "A DSM user without two-factor login (make one in the administrators group, or with read access to the system info). Turn on “Accept self-signed certificates” unless DSM has a trusted one.",
    views: [
      { id: "overview", label: "System and volumes", interval: 60, limit: false },
    ],
  },
  unraid: {
    id: "unraid",
    name: "Unraid",
    icon: "unraid",
    category: "Infrastructure",
    urlPlaceholder: "http://10.0.0.5",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Unraid 7.2 or newer (or the Unraid Connect plugin): Settings → Management Access → API Keys → Create, with read access to info, array and docker.",
    views: [
      { id: "overview", label: "Array, CPU, memory", interval: 60, limit: false },
    ],
  },
  openmediavault: {
    id: "openmediavault",
    name: "openmediavault",
    icon: "openmediavault",
    category: "Infrastructure",
    urlPlaceholder: "http://10.0.0.5",
    fields: [{ key: "username", label: "Username", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "An openmediavault web login (admin, or a user in the openmediavault-admin group).",
    views: [
      { id: "overview", label: "System and file systems", interval: 60, limit: false },
    ],
  },
  kubernetes: {
    id: "kubernetes",
    name: "Kubernetes",
    icon: "kubernetes",
    category: "Infrastructure",
    urlPlaceholder: "https://10.0.0.5:6443",
    fields: [{ key: "apiKey", label: "Bearer token", secret: true }],
    help: "A service account token with get/list on nodes and pods (e.g. a ClusterRole “view” binding): kubectl create token <account>. Turn on “Accept self-signed certificates” for the cluster's own CA.",
    views: [
      { id: "nodes", label: "Nodes", interval: 60, limit: true },
      { id: "pods", label: "Pods that aren't running", interval: 60, limit: true, params: [{ key: "namespace", label: "Namespace", list: false, pattern: "[a-z0-9-]{1,63}", hint: "Empty for all namespaces.", optional: true }] },
    ],
  },
  coolify: {
    id: "coolify",
    name: "Coolify",
    icon: "coolify",
    category: "Infrastructure",
    urlPlaceholder: "https://coolify.example.com",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Keys & Tokens → API tokens → Create (permission read; deploy for the start/stop/restart buttons).",
    views: [
      { id: "applications", label: "Applications", interval: 30, limit: true },
    ],
  },
  gotify: {
    id: "gotify",
    name: "Gotify",
    icon: "gotify",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "Client token (to read)", secret: true }, { key: "password", label: "App token (to send)", secret: true, optional: true }],
    help: "Clients → Create client: its token reads the messages. Apps → Create application: its token sends (optional).",
    views: [
      { id: "messages", label: "Messages", interval: 30, limit: true },
    ],
  },
  ntfy: {
    id: "ntfy",
    name: "ntfy",
    icon: "ntfy",
    category: "Apps",
    urlPlaceholder: "https://ntfy.sh",
    fields: [{ key: "apiKey", label: "Access token", secret: true, optional: true }, { key: "username", label: "Username", secret: false, optional: true }, { key: "password", label: "Password", secret: true, optional: true }],
    help: "An access token (Account → Access tokens) or a login, if the topic is protected; nothing for open topics.",
    views: [
      { id: "messages", label: "Messages of a topic", interval: 30, limit: true, params: [{ key: "topic", label: "Topic", list: false, pattern: "[\\w-]{1,64}", placeholder: "homelab", hint: "The topic's name." }] },
    ],
  },
  paperless: {
    id: "paperless",
    name: "Paperless-ngx",
    icon: "paperless-ngx",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8000",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Your profile (top right) → My Profile → API Auth Token.",
    views: [
      { id: "documents", label: "Inbox and newest documents", interval: 300, limit: true },
    ],
  },
  mealie: {
    id: "mealie",
    name: "Mealie",
    icon: "mealie",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:9000",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Your profile → API Tokens → Generate (Mealie 2).",
    views: [
      { id: "today", label: "Today's meal plan", interval: 600, limit: false },
      { id: "stats", label: "Statistics", interval: 3600, limit: false },
    ],
  },
  tandoor: {
    id: "tandoor",
    name: "Tandoor",
    icon: "tandoor",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Settings → API → Generate token (scope read).",
    views: [
      { id: "today", label: "Today's meal plan", interval: 600, limit: false },
    ],
  },
  karakeep: {
    id: "karakeep",
    name: "Karakeep",
    icon: "karakeep",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:3000",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Settings → API Keys → New API key.",
    views: [
      { id: "bookmarks", label: "Newest bookmarks", interval: 300, limit: true },
    ],
  },
  linkwarden: {
    id: "linkwarden",
    name: "Linkwarden",
    icon: "linkwarden",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:3000",
    fields: [{ key: "apiKey", label: "Access token", secret: true }],
    help: "Settings → Access Tokens → New access token.",
    views: [
      { id: "links", label: "Newest links", interval: 300, limit: true },
    ],
  },
  miniflux: {
    id: "miniflux",
    name: "Miniflux",
    icon: "miniflux",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Settings → API keys → Create a new API key.",
    views: [
      { id: "unread", label: "Unread entries", interval: 120, limit: true },
    ],
  },
  trilium: {
    id: "trilium",
    name: "Trilium",
    icon: "trilium",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "ETAPI token", secret: true }],
    help: "Options → ETAPI → Create new ETAPI token.",
    views: [
      { id: "recent", label: "Recently changed notes", interval: 300, limit: true },
    ],
  },
  homebox: {
    id: "homebox",
    name: "Homebox",
    icon: "homebox",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:7745",
    fields: [{ key: "username", label: "Email", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "A Homebox login.",
    views: [
      { id: "stats", label: "Inventory", interval: 3600, limit: false },
    ],
  },
  spoolman: {
    id: "spoolman",
    name: "Spoolman",
    icon: "spoolman",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:7912",
    fields: [],
    help: "No key: Spoolman's API is open.",
    views: [
      { id: "spools", label: "Spools", interval: 300, limit: true },
    ],
  },
  llamacpp: {
    id: "llamacpp",
    name: "llama.cpp server",
    icon: "llama-cpp",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "API key", secret: true, optional: true }],
    help: "An API key only if llama-server runs with --api-key.",
    views: [
      { id: "status", label: "Model and slots", interval: 30, limit: false },
    ],
  },
  syncthingrelay: {
    id: "syncthingrelay",
    name: "Syncthing relay",
    icon: "syncthing",
    category: "Network",
    urlPlaceholder: "http://10.0.0.5:22070",
    fields: [],
    help: "The relay's status port (22070).",
    views: [
      { id: "status", label: "Relay status", interval: 60, limit: false },
    ],
  },
  portainer: {
    id: "portainer",
    name: "Portainer",
    icon: "portainer",
    category: "Infrastructure",
    urlPlaceholder: "https://10.0.0.5:9443",
    fields: [{ key: "apiKey", label: "Access token", secret: true }],
    help: "My account → Access tokens → Add access token. Stacks of the environment set in the block; start and stop need an admin's token.",
    views: [
      { id: "stacks", label: "Stacks", interval: 30, limit: true, params: [{ key: "endpoint", label: "Environment ID", list: false, pattern: "\\d{1,6}", placeholder: "1", hint: "The number in the environment's address (…/#!/1/docker).", optional: true }] },
    ],
  },
  arcane: {
    id: "arcane",
    name: "Arcane",
    icon: "arcane",
    category: "Infrastructure",
    urlPlaceholder: "http://10.0.0.5:3552",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Settings → API keys → Create (arc_…). The block shows one environment: 0 is the local Docker.",
    views: [
      { id: "projects", label: "Projects (compose stacks)", interval: 30, limit: true, params: [{ key: "env", label: "Environment", list: false, pattern: "[\\w-]{1,64}", placeholder: "0", hint: "0 for the local Docker, or a remote environment's ID.", optional: true }] },
      { id: "containers", label: "Containers", interval: 30, limit: true, params: [{ key: "env", label: "Environment", list: false, pattern: "[\\w-]{1,64}", placeholder: "0", hint: "0 for the local Docker, or a remote environment's ID.", optional: true }] },
    ],
  },
  komodo: {
    id: "komodo",
    name: "Komodo",
    icon: "komodo",
    category: "Infrastructure",
    urlPlaceholder: "https://komodo.example.com",
    fields: [{ key: "username", label: "API key (K-…)", secret: false }, { key: "password", label: "API secret (S-…)", secret: true }],
    help: "Settings → Profile → API keys → New: the key (K-…) and the secret (S-…).",
    views: [
      { id: "stacks", label: "Stacks", interval: 30, limit: true },
      { id: "servers", label: "Servers", interval: 60, limit: true },
    ],
  },
  pbs: {
    id: "pbs",
    name: "Proxmox Backup Server",
    icon: "proxmox",
    category: "Infrastructure",
    urlPlaceholder: "https://10.0.0.5:8007",
    fields: [{ key: "username", label: "Token ID", secret: false }, { key: "password", label: "Secret", secret: true }],
    help: "Configuration → Access Control → API Token → Add (e.g. specula@pbs!dash), and give it the role Audit (DatastoreAudit is enough for the datastores) on /. Turn on “Accept self-signed certificates” unless PBS has a trusted one.",
    views: [
      { id: "datastores", label: "Datastores and last backups", interval: 300, limit: true },
    ],
  },
  duplicati: {
    id: "duplicati",
    name: "Duplicati",
    icon: "duplicati",
    category: "Infrastructure",
    urlPlaceholder: "http://10.0.0.5:8200",
    fields: [{ key: "password", label: "UI password", secret: true }],
    help: "The password of Duplicati's web interface (Duplicati 2.1 or newer).",
    views: [
      { id: "backups", label: "Backups", interval: 120, limit: true },
    ],
  },
  tailscale: {
    id: "tailscale",
    name: "Tailscale",
    icon: "tailscale",
    category: "Network",
    urlPlaceholder: "https://api.tailscale.com",
    fields: [{ key: "apiKey", label: "API access token", secret: true }],
    help: "Admin console → Settings → Keys → Generate access token (tskey-api-…). The address stays https://api.tailscale.com.",
    views: [
      { id: "devices", label: "Devices", interval: 120, limit: true },
    ],
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare Tunnels",
    icon: "cloudflare",
    category: "Network",
    urlPlaceholder: "https://api.cloudflare.com",
    fields: [{ key: "apiKey", label: "API token", secret: true }, { key: "username", label: "Account ID", secret: false }],
    help: "My Profile → API Tokens → Create token with “Cloudflare Tunnel: Read” for the account; the account ID is on the account's overview page. The address stays https://api.cloudflare.com.",
    views: [
      { id: "tunnels", label: "Tunnels", interval: 120, limit: true },
    ],
  },
  authentik: {
    id: "authentik",
    name: "authentik",
    icon: "authentik",
    category: "Network",
    urlPlaceholder: "https://auth.example.com",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Directory → Tokens and App passwords → Create (intent API) for a user that may read users and events.",
    views: [
      { id: "overview", label: "Users and failed logins", interval: 300, limit: true },
    ],
  },
  npm: {
    id: "npm",
    name: "Nginx Proxy Manager",
    icon: "nginx-proxy-manager",
    category: "Network",
    urlPlaceholder: "http://10.0.0.5:81",
    fields: [{ key: "username", label: "Email", secret: false }, { key: "password", label: "Password", secret: true }],
    help: "An NPM login (a user with view rights on proxy hosts and certificates is enough).",
    views: [
      { id: "hosts", label: "Proxy hosts and certificates", interval: 300, limit: true },
    ],
  },
  crowdsec: {
    id: "crowdsec",
    name: "CrowdSec",
    icon: "crowdsec",
    category: "Network",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "Bouncer key", secret: true }],
    help: "cscli bouncers add specula — the key it prints (read-only access to decisions).",
    views: [
      { id: "decisions", label: "Active decisions", interval: 120, limit: true },
    ],
  },
  gitea: {
    id: "gitea",
    name: "Gitea / Forgejo",
    icon: "gitea",
    category: "Apps",
    urlPlaceholder: "https://git.example.com",
    fields: [{ key: "apiKey", label: "Access token", secret: true }],
    help: "Settings → Applications → Generate token (scopes read:notification, read:issue, read:repository).",
    views: [
      { id: "notifications", label: "Unread notifications", interval: 120, limit: true },
    ],
  },
  vikunja: {
    id: "vikunja",
    name: "Vikunja",
    icon: "vikunja",
    category: "Apps",
    urlPlaceholder: "https://tasks.example.com",
    fields: [{ key: "apiKey", label: "API token", secret: true }],
    help: "Settings → API tokens → Create (tasks: read all, update for the done button).",
    views: [
      { id: "tasks", label: "Open tasks", interval: 300, limit: true },
    ],
  },
  firefly: {
    id: "firefly",
    name: "Firefly III",
    icon: "firefly-iii",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "apiKey", label: "Personal access token", secret: true }],
    help: "Options → Profile → OAuth → Personal access tokens → Create new token.",
    views: [
      { id: "summary", label: "This month", interval: 900, limit: false },
    ],
  },
  freshrss: {
    id: "freshrss",
    name: "FreshRSS",
    icon: "freshrss",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8080",
    fields: [{ key: "username", label: "Username", secret: false }, { key: "password", label: "API password", secret: true }],
    help: "Settings → Profile → API management: set an API password (and allow the API under Settings → Authentication).",
    views: [
      { id: "unread", label: "Unread", interval: 300, limit: true },
    ],
  },
  changedetection: {
    id: "changedetection",
    name: "changedetection.io",
    icon: "changedetection",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:5000",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Settings → API → API key.",
    views: [
      { id: "watches", label: "Changed watches", interval: 300, limit: true },
    ],
  },
  syncthing: {
    id: "syncthing",
    name: "Syncthing",
    icon: "syncthing",
    category: "Apps",
    urlPlaceholder: "http://10.0.0.5:8384",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    help: "Actions → Settings → General → API Key.",
    views: [
      { id: "folders", label: "Folders and devices", interval: 60, limit: true },
    ],
  },
}

export const isServiceId = (v: unknown): v is ServiceId => typeof v === "string" && (SERVICE_IDS as readonly string[]).includes(v)

export const viewOf = (service: ServiceId, view: string): ViewDef | undefined => SERVICES[service].views.find((v) => v.id === view)

// --- What the server sends a block --------------------------------------------------------

export type Tone = "ok" | "warn" | "down" | "idle" | "busy"
export type ActionIcon =
  | "pause" | "play" | "check" | "x" | "refresh" | "search" | "shield" | "shield-off" | "test" | "power" | "stop" | "rotate" | "toggle-on" | "toggle-off" | "zap"
  | "gauge" | "turtle" | "timer" | "scan" | "archive" | "camera" | "ticket" | "plug" | "thermometer" | "volume" | "skip" | "list" | "send" | "download" | "trash"

export type Stat = { label: string; value: string; tone?: Tone }
export type Meter = { label: string; percent: number; detail?: string }
/** A value the button asks for before it runs (a speed limit, a temperature, an option…). */
export type ActionInput =
  | { kind: "number"; label: string; min: number; max: number; step?: number; unit?: string; value?: number }
  | { kind: "text"; label: string; max: number; placeholder?: string }
  | { kind: "choice"; label: string; options: string[]; value?: string }
export type ActionRef = { id: string; label: string; icon: ActionIcon; confirm?: string; input?: ActionInput }
export type Item = {
  id: string
  title: string
  subtitle?: string
  tone?: Tone
  /** Short state word ("Downloading", "Running"…). */
  state?: string
  /** 0–100 */
  progress?: number
  meta?: string[]
  /** ISO time, shown in the viewer's own format. */
  when?: string
  /** Whether `when` is a day only (no time of day). */
  dateOnly?: boolean
  /** A poster or cover: https only. */
  image?: string
  actions?: ActionRef[]
}
/** Pictures of a slideshow; the browser loads them through Specula (/api/service/image). */
export type Picture = { id: string; caption?: string }

export type ServiceData = {
  gallery?: Picture[]
  stats?: Stat[]
  meters?: Meter[]
  items?: Item[]
  /** Items that exist beyond those shown. */
  more?: number
  empty?: string
  actions?: ActionRef[]
}

export type ParamValues = Record<string, string | string[]>

/**
 * The block's settings for a view, checked: every value must fully match the pattern; lists are
 * trimmed, deduplicated and cut to their maximum. Returns the values or the first problem.
 */
export function parseParams(view: ViewDef, raw: Record<string, string> | undefined): { values: ParamValues } | { error: string } {
  const values: ParamValues = {}
  for (const p of view.params ?? []) {
    const re = new RegExp(`^(?:${p.pattern})$`)
    const text = typeof raw?.[p.key] === "string" ? raw[p.key] : ""
    if (p.list) {
      const list = [...new Set(text.split(/[\r\n,]+/).map((x) => x.trim()).filter(Boolean))]
      const bad = list.find((x) => !re.test(x))
      if (bad) return { error: `${p.label}: “${bad.slice(0, 80)}” isn't valid.` }
      if (list.length > (p.max ?? 20)) return { error: `${p.label}: at most ${p.max ?? 20}.` }
      if (!list.length && !p.optional) return { error: `Enter the ${p.label.toLowerCase()} in the block's settings.` }
      values[p.key] = list
    } else {
      const v = text.trim()
      if (v && !re.test(v)) return { error: `${p.label}: “${v.slice(0, 80)}” isn't valid.` }
      if (!v && !p.optional) return { error: `Enter the ${p.label.toLowerCase()} in the block's settings.` }
      values[p.key] = v
    }
  }
  return { values }
}

/** An entry on the calendar: `day` (YYYY-MM-DD) for a whole day, `start` (ISO) for a time. */
export type CalEvent = { day?: string; start?: string; end?: string; title: string; detail?: string; source: string; tone?: Tone }

/** The services whose releases the calendar can show. */
export const CALENDAR_SERVICES: ServiceId[] = ["sonarr", "radarr", "lidarr", "readarr"]

export type ReleaseHost = "github" | "gitlab" | "codeberg" | "docker"
export type ReleaseSource = { host: ReleaseHost; path: string }
export type Release = { source: string; host: ReleaseHost; version: string; date?: string; url: string; prerelease?: boolean; error?: string }

/**
 * A line of the releases block: "github:owner/repo", "docker:nginx", or the project's web address
 * (https://github.com/owner/repo, https://hub.docker.com/r/ns/image, …). Null if it isn't one.
 */
export function parseReleaseSource(line: string): ReleaseSource | null {
  let s = line.trim()
  if (!s) return null
  const web: Array<[RegExp, ReleaseHost]> = [
    [/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#]+\/[^/?#]+)/i, "github"],
    [/^(?:https?:\/\/)?(?:www\.)?gitlab\.com\/([^?#]+?)(?:\/-\/.*)?\/?$/i, "gitlab"],
    [/^(?:https?:\/\/)?codeberg\.org\/([^/?#]+\/[^/?#]+)/i, "codeberg"],
    [/^(?:https?:\/\/)?hub\.docker\.com\/(?:r\/([^/?#]+\/[^/?#]+)|_\/([^/?#]+))/i, "docker"],
  ]
  for (const [re, host] of web) {
    const m = re.exec(s)
    if (m) {
      s = `${host}:${m[1] ?? m[2]}`
      break
    }
  }
  const m = /^(github|gitlab|codeberg|docker):(.+)$/i.exec(s)
  if (!m) return null
  const host = m[1].toLowerCase() as ReleaseHost
  let path = m[2].trim().replace(/\.git$/, "").replace(/\/+$/, "")
  if (host === "docker" && !path.includes("/")) path = `library/${path}`
  const ok =
    host === "gitlab"
      ? /^[\w.-]{1,100}(?:\/[\w.-]{1,100}){1,5}$/.test(path)
      : /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(path)
  if (!ok || path.split("/").some((part) => part === "." || part === "..")) return null
  return { host, path }
}
