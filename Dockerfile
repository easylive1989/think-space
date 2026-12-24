# syntax=docker/dockerfile:1
# Think Space: one container serving the API and the web build. Built for linux/arm64 (the VPS).

# --- web build (full image: npm ci also compiles better-sqlite3 for the workspace) ---
FROM node:22-bookworm AS web
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# web's postinstall takes Excalidraw's link icon off cards and embeds
COPY web/scripts web/scripts
RUN npm ci --no-audit --no-fund
COPY shared shared
COPY web web
# vite.config.ts credits the trial's Service Worker packages on the trial's licenses page (a list, no imports)
COPY trial/src/worker-packages.ts trial/src/
# the version 設定 shows, from deploy.sh (there is no .git here): web/vite-version.ts
ARG THINK_VERSION
RUN npm run build -w web

# --- production dependencies of the server (native modules may need a compiler) ---
FROM node:22-bookworm AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server --workspace shared --no-audit --no-fund

# --- Litestream: backs think.db up continuously (docs/superpowers/specs/2026-11-04-r2-backup-design.md) ---
# version and digest pinned (the digest is the multi-arch index, so arm64 and amd64 both resolve)
FROM litestream/litestream:0.5.17@sha256:4b02b9859a6b6b4087d8b8944e15f7e984bd7957cba322bbeee38b0e27b9656a AS litestream

# --- runtime ---
FROM node:22-bookworm-slim
# SVG images (an AI's diagrams) are rasterised here; without fonts every character becomes an empty box.
# Noto Sans CJK covers Traditional and Simplified Chinese, Japanese, Korean and Latin.
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-noto-cjk \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=8787 DB_PATH=/data/think.db FILES_DIR=/data/files WEB_DIST=/app/web/dist
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json tsconfig.base.json ./
COPY shared shared
COPY server/package.json server/tsconfig.json server/
COPY server/src server/src
COPY --from=web /app/web/dist web/dist
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY deploy/litestream /etc/litestream
COPY deploy/entrypoint.sh /usr/local/bin/think-entrypoint
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
WORKDIR /app/server
# runs the server under Litestream when R2 is configured, otherwise as is
ENTRYPOINT ["think-entrypoint"]
CMD ["node", "--import", "tsx", "src/main.ts"]
