# syntax=docker/dockerfile:1

# ---- build: install all deps, compile TypeScript ------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

# ---- runtime: production deps + compiled output, non-root ---------------------
FROM node:22-alpine AS runtime
# The release id of this build (error tracking, docs/error-tracking-api.md): set by CI, never a secret.
ARG RELEASE_VERSION=dev
ARG GIT_SHA=
ENV NODE_ENV=production RELEASE_VERSION=$RELEASE_VERSION GIT_SHA=$GIT_SHA
WORKDIR /app
RUN apk add --no-cache tini
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-8080}/health/live" > /dev/null || exit 1
# tini forwards SIGTERM so the app drains connections before exiting.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/server.js"]
# Migrations run as a separate release step with the same image:
#   docker run --rm --env-file … oes-backend node dist/database/cli/migrate.js latest
