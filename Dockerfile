# syntax=docker/dockerfile:1.7
# Built on Alpine; the build's native tools (Next.js' compiler, Tailwind) ship prebuilt musl
# binaries, so no compiler is needed. The image that runs has no shell, no BusyBox and no package
# manager: only the Node.js runtime, the few libraries it links against, and the dashboard.
FROM node:22-alpine3.23 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: no third-party install scripts run during the build.
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/tmp/build-data
COPY tsconfig.json next.config.ts postcss.config.mjs proxy.ts instrumentation.ts ./
COPY scripts ./scripts
COPY app ./app
COPY components ./components
COPY hooks ./hooks
COPY lib ./lib
COPY public ./public
RUN npm run build

# The runtime file system, assembled in /rootfs. The libraries come from Alpine's packages, installed
# with their package database, so image scanners see exactly what is there.
FROM node:22-alpine3.23 AS rootfs
RUN apk upgrade --no-cache \
 && mkdir -p /rootfs/etc/apk \
 && cp -a /etc/apk/keys /etc/apk/repositories /rootfs/etc/apk/ \
 && apk add --no-cache --root /rootfs --initdb --no-scripts \
      alpine-release musl libgcc libstdc++ ca-certificates-bundle \
 && rm -rf /rootfs/etc/apk/keys /rootfs/etc/apk/repositories /rootfs/etc/apk/cache /rootfs/var/cache/apk \
 && mkdir -p /rootfs/usr/local/bin /rootfs/app /rootfs/data /rootfs/tmp \
 && cp /usr/local/bin/node /rootfs/usr/local/bin/node \
 && chmod 700 /rootfs/data && chmod 1777 /rootfs/tmp
# Application files stay root-owned and read-only for the runtime user. `npm run build` has already
# copied .next/static and public next to the standalone server (scripts/prepare-standalone.mjs).
COPY --from=build /app/.next/standalone /rootfs/app/
COPY docker-entrypoint.cjs /rootfs/app/
# Fail the build, not the first start, if the runtime is missing anything: Node.js itself, full ICU
# (clock and calendar in every language and time zone), scrypt (passwords), TLS (feeds, weather,
# music), workers, and the system figures of the "Server resources" block.
RUN chroot /rootfs /usr/local/bin/node -e ' \
  const assert = require("node:assert"); \
  assert.match(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", month: "long" }).format(0), /Januar/); \
  assert.match(new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", weekday: "long" }).format(0), /曜日/); \
  assert.equal(require("node:crypto").scryptSync("x", "salt", 16).length, 16); \
  require("node:tls").createSecureContext(); \
  assert.ok(require("node:fs").statfsSync("/").blocks > 0); \
  assert.ok(typeof fetch === "function"); \
  new (require("node:worker_threads").Worker)("process.exit(0)", { eval: true }).on("exit", (c) => process.exit(c)); \
  console.log("runtime ok:", process.version, process.versions.icu);'

FROM scratch AS runner
LABEL org.opencontainers.image.title="Specula" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/Pragma-1/Specula" \
      org.opencontainers.image.url="https://github.com/Pragma-1/Specula" \
      org.opencontainers.image.description="Self-hosted dashboard you arrange in the browser: apps, status, weather, feeds, music"
COPY --from=rootfs /rootfs/ /
ENV PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp \
    NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 DATA_DIR=/data
WORKDIR /app
# No USER line on purpose: the entrypoint starts as root, applies PUID/PGID to /data, then drops root.
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["node", "docker-entrypoint.cjs"]
