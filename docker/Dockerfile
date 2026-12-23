# syntax=docker/dockerfile:1.7
# rooster: single-container image (see docs/spec/08-operations.md §1)

# Base images are pinned by digest (Dependabot bumps them; ADR 0017).
# Debian 13 for both: distroless's nodejs24-debian12 stopped at Node 24.14.0 (1.15.2).
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# ---- dependencies (cached on lockfile + manifests) ----
FROM base AS deps
# Toolchain for native modules (better-sqlite3) when no prebuilt binary matches.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/i18n/package.json packages/i18n/
COPY packages/tokens/package.json packages/tokens/
COPY packages/api-client/package.json packages/api-client/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---- build ----
FROM deps AS build
COPY . .
RUN pnpm --filter @rooster/web build \
 && pnpm --filter @rooster/server build
# Runtime folder: the bundled server (all JS deps inlined by tsdown), the web build, and a
# node_modules containing only the native modules that cannot be bundled (better-sqlite3, and
# sharp with its prebuilt libvips for the target platform). LICENSE and THIRD-PARTY-NOTICES.txt
# sit next to them, and the notices are also served at /third-party-notices.txt.
# Slimming (WP 11.4): better-sqlite3 ships prebuilt binaries for every platform; only this
# one stays (glibc Linux, the architecture being built). The web build's source maps go too:
# the server never serves them (lib/web-app.ts refuses *.map).
RUN mkdir -p /out /out-data \
 && cp -r apps/server/dist /out/dist \
 && cp -r apps/web/dist /out/public \
 && cp LICENSE THIRD-PARTY-NOTICES.txt /out/ \
 && cp THIRD-PARTY-NOTICES.txt /out/public/third-party-notices.txt \
 && SQLITE_VERSION="$(node -p "require('./apps/server/node_modules/better-sqlite3/package.json').version")" \
 && SHARP_VERSION="$(node -p "require('./apps/server/node_modules/sharp/package.json').version")" \
 && printf '{"name":"rooster-server","private":true,"type":"module","dependencies":{"better-sqlite3":"%s","sharp":"%s"}}\n' "$SQLITE_VERSION" "$SHARP_VERSION" > /out/package.json \
 && cd /out && npm install --omit=dev --no-audit --no-fund --no-package-lock \
 && rm -rf /out/node_modules/better-sqlite3/deps /out/node_modules/better-sqlite3/src \
 && ARCH="$(node -p process.arch)" \
 && PREBUILDS=/out/node_modules/better-sqlite3/prebuilds \
 && if [ -f "$PREBUILDS/linux-${ARCH}.node" ]; then \
      find "$PREBUILDS" -type f ! -name "linux-${ARCH}.node" -delete; \
    fi \
 && find /out/public -name '*.map' -type f -delete

# ---- runtime ----
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe AS runtime
ARG ROOSTER_VERSION=1.15.3
ARG ROOSTER_GIT_SHA=dev
LABEL org.opencontainers.image.title="rooster" \
      org.opencontainers.image.source="https://github.com/ebner/rooster" \
      org.opencontainers.image.version="${ROOSTER_VERSION}" \
      org.opencontainers.image.revision="${ROOSTER_GIT_SHA}"
# MALLOC_ARENA_MAX: glibc's per-thread malloc arenas keep memory freed after a burst of
# requests, which held idle RSS above the 150 MB budget (10 §4); two arenas return it (WP 11.4).
ENV NODE_ENV=production \
    MALLOC_ARENA_MAX=2 \
    ROOSTER_DATA_DIR=/data \
    ROOSTER_GIT_SHA=${ROOSTER_GIT_SHA} \
    PORT=3000
# Root-owned and read-only for the server's user (the base image's default user is nonroot,
# so /app is created as root here): a compromised process cannot rewrite or swap the server
# code or the web assets it serves. Only /data is writable.
USER 0:0
WORKDIR /app
COPY --from=build /out /app
# Pre-create /data owned by the nonroot user (UID 65532) so a fresh named volume inherits it
# (distroless has no shell, so we copy an empty directory instead of running mkdir).
COPY --from=build --chown=nonroot:nonroot /out-data /data
USER nonroot
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/nodejs/bin/node", "/app/dist/healthcheck.js"]
CMD ["/app/dist/main.js"]
