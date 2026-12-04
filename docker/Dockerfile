# syntax=docker/dockerfile:1
#
# Two images come out of this file:
#   game  the Node game server (also able to run the Telegram bot, and to serve the client by itself)
#   web   Caddy with the built client inside it
# Build from the repository root:  docker build -f docker/Dockerfile --target game -t dustline-game .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true
RUN corepack enable
WORKDIR /app

# ---- everything needed to build ------------------------------------------------------------------------
FROM base AS build
# better-sqlite3 and the canvas library download ready-made binaries for x64 and arm64. The compiler is
# here only so that an unusual platform can still build them from source.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
COPY tools/package.json tools/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
# client (with .br and .gz copies of its files), then the server bundle
RUN pnpm build

# ---- what the server needs at run time, without the build tools ----------------------------------------
FROM build AS runtime-deps
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules tools/node_modules
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod --filter "@dustline/server..."

# ---- game server ---------------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS game
# fonts for player names in scripts the game's own fonts do not cover (results card)
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=2567
ENV DATABASE_PATH=/data/dustline.sqlite
WORKDIR /app
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=runtime-deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=runtime-deps /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=runtime-deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/client/dist ./apps/client/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 2567
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 2567) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]

# ---- web server ----------------------------------------------------------------------------------------
FROM caddy:2-alpine AS web
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/client/dist /srv
