# Security

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Use GitHub's private reporting instead: **Security → Report a vulnerability** on this repository. Include what you found, how to reproduce it and which image tag you tested. You will get an answer within a week; fixes are released as a new `latest` image and noted in the [changelog](CHANGELOG.md).

## Supported versions

Only the newest release (`astaldoo/specula:latest`) receives security fixes. Updating is `docker compose -f docker.yaml pull && docker compose -f docker.yaml up -d`. `latest` and the minor tag are rebuilt every Monday with the base image's fixes.

## What visitors can see

Unless **Require sign-in to view** is on, everyone who can open the page sees the whole dashboard, including app addresses such as internal IPs and the content of notes. Editing always needs the password. If Specula is reachable from the internet, turn private mode on or put it behind your proxy's login.

## Design

### Accounts

| Area | Implementation |
| --- | --- |
| Password | scrypt (N = 2^15, r = 8, p = 1), 8–512 characters. At most two hashes run at a time, so a flood of logins queues instead of exhausting memory. |
| First password | Needs the one-time setup code printed in the server log (or `ADMIN_PASSWORD` before the first start), so nobody who merely reaches the page can claim the dashboard. The code works once. |
| Sessions | HMAC-SHA256-signed cookie with expiry and a session version; `HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS. Changing the password or "Sign out everywhere else" bumps the version and invalidates every other session, stolen cookies included. |
| Locale cookie | `specula_locale` (language and time zone, set by the page itself) lets the server render the clock and calendar. It is length-limited, matched against strict patterns and checked by `Intl` before use; anything else is ignored. It only changes how dates are formatted. |
| Lock-out | 5 wrong passwords lock that client for 30 s, doubling with every further failure up to 15 min. Many failures across all clients slow everyone down a little; signed-in browsers are unaffected. The client is identified by `CF-Connecting-IP`, `X-Real-IP` or the last `X-Forwarded-For` entry — keep the port on your LAN and publish it only through the proxy or tunnel, or clients can forge these. |
| Damaged files | An unreadable `auth.json` stops sign-in (fail closed) instead of being recreated, which would reset the password. |

### Requests and content

| Area | Implementation |
| --- | --- |
| CSRF | Every change must be JSON, carry a same-origin `Origin` (if any) and, where browsers send it, `Sec-Fetch-Site: same-origin` — so not even a sibling subdomain can send one. Uploads also need a custom header. |
| CSP | Per-request nonce with `strict-dynamic`, no inline scripts without it, `frame-ancestors 'self'`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, a restrictive `Permissions-Policy`. API answers carry `Content-Security-Policy: sandbox` and `Cross-Origin-Resource-Policy: same-origin`. |
| Validation | Every saved dashboard passes a strict schema on the server: link schemes (`javascript:`, `data:`, `vbscript:` refused, also obfuscated), colours, font names, sizes, list lengths. Layout values are clamped so a tampered file can't make viewers' browsers build gigantic boards. Theme CSS is escaped before it reaches a `<style>` element. |
| Content | Markdown never renders raw HTML. Feed titles are stripped of tags and only `http(s)` links are kept. Embedded pages and the app overlay are sandboxed and can't navigate the dashboard. |
| Uploads | Images only, decided by their bytes, 1 MB at most, stored under their content hash. SVGs are served with `Content-Security-Policy: sandbox`. |
| Limits | Bodies are read with a running limit (4 KB logins, 2 MB dashboard, 1 MB icons). Live-update streams are capped at 200, and 24 per client. Imports from other dashboards are capped at 1 MB with YAML alias expansion limited. |

### Outbound requests

| Area | Implementation |
| --- | --- |
| Targets | The server only checks status, reads feeds or talks to Navidrome for addresses saved in the dashboard by the admin, and loads the weather from the fixed address of the chosen source. It is no open proxy. |
| Feeds | Read with a 5 MB running limit, redirects followed at most 5 times and only to `http(s)`, `DOCTYPE`/entity declarations removed before parsing (no "billion laughs"), failures cached for 2 minutes. |
| Music | Library answers capped at 8 MB. The stream proxy only passes audio through — anything else (an HTML error page, say) is sent as `application/octet-stream` — and covers must be raster images (SVG refused). Credentials are encrypted with AES-256-GCM, never sent to the browser. |
| Weather | Only the fixed address of the block's source (Open-Meteo, OpenWeatherMap, WeatherAPI.com, Google, Apple), never redirects (a key in the address can't travel on), 10 s timeout, answers capped at 2 MB and checked field by field. Place, units and source come from the saved block, never from the request; one answer per block is shared for 10 minutes, so visitors can't use up a key's quota. Keys are saved only after a successful test, by a signed-in admin, encrypted with AES-256-GCM, never sent to the browser or written to the log; error messages never contain the request address. Apple tokens are signed on the server (ES256, 1 hour). |
| Status | Visitors see up/down and response time, not the underlying network errors (host names, internal messages). |

### Container

- **The image** is built `FROM scratch`: the Node.js runtime, the Alpine libraries it links against (`musl`, `libgcc`, `libstdc++`, CA certificates, installed with their package database so scanners see them) and Specula. No shell, no BusyBox, no package manager, so a flaw in the app can't be turned into a shell in the container. A self-test in the build fails it if the runtime lacks anything (ICU, scrypt, TLS, workers, `statfs`). The app files belong to root and aren't writable for the server.
- **Start:** `docker-entrypoint.cjs` starts as root only to give the data folder to `PUID:PGID` (symbolic links are changed themselves, never followed; system paths are refused as `DATA_DIR`), sets it to `700`, then drops root for good (`setgroups([])`, `setgid`, `setuid`, and a check that `setuid(0)` fails). `PUID`/`PGID` `0` and anything but a number are refused. `auth.json` and `secrets.json` are `600`.
- **`docker.yaml`** adds `no-new-privileges`, `cap_drop: ALL` plus only `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETGID`, `SETUID` (for that start; the server itself then has none), a read-only root file system and `/tmp` as a small tmpfs, and passes only the variables it lists into the container.

### Supply chain

- **Before every push**, a git hook (`scripts/hooks/pre-push`, turned on by `npm install`) runs [Trivy](https://trivy.dev) on exactly what is pushed: the files of each pushed branch or tag (known vulnerabilities in the dependencies, secrets, Dockerfile misconfigurations) and every line the pushed commits add (secrets, so a key committed and removed again is caught too). A HIGH or CRITICAL finding with a fix, or a check that can't finish, stops the push. `trivy.yaml` sets what is checked; `.trivyignore` lists what doesn't apply, each with its reason.
- **In CI**, Trivy checks the repository the same way and the built image (Alpine packages, the production dependencies, secrets) before anything is published, and the image is started with `docker.yaml` and checked from outside (health, user 1000, ownership of the data folder, no shell or package manager, read-only app files, setup, sign-in, a foreign-origin save refused, a save). Trivy itself is a pinned release whose download is checked against a pinned SHA-256 (taken from the release's Sigstore-verified checksums), not a third-party action: in March 2026 most tags of the official Trivy actions were rewritten to steal CI secrets.
- **Everything else**: GitHub actions are pinned to commits; the image installs dependencies without running their install scripts; `npm audit` fails CI on high-severity advisories in production dependencies; every published image carries a signed build record (provenance) and a package list (SBOM).
