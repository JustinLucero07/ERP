# syntax=docker/dockerfile:1.7
# One recipe, two images (built from the same compiled monorepo):
#   erp-server  API, worker and CLI tools (migrations, first administrator, demo data)   docker build --target server -t erp-server .
#   erp-web     Next.js web app in standalone mode                                        docker build --target web -t erp-web .
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ENV CI=true NEXT_TELEMETRY_DISABLED=1 PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app

FROM base AS build
# dependency download is cached by the lockfile alone
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --offline --frozen-lockfile
# the web app proxies nothing in production (Caddy routes /api to the API), but the rewrite target must exist at build time
ARG API_URL=http://api:3001
ENV API_URL=${API_URL} NEXT_OUTPUT=standalone
RUN pnpm build
FROM build AS server-deps
# server dependencies only: production dependencies of the worker and of every workspace package it uses (the API and all
# installed modules), exactly as locked; the web app and the build tooling are left out
RUN find . -name node_modules -type d -prune -exec rm -rf {} + \
 && rm -rf apps/web
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --offline --frozen-lockfile --prod --ignore-scripts --filter "@erp/worker..."

FROM ${NODE_IMAGE} AS server
ENV NODE_ENV=production
RUN apk add --no-cache tini
WORKDIR /app
COPY --from=server-deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=server-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=server-deps --chown=node:node /app/packages ./packages
COPY --from=server-deps --chown=node:node /app/core ./core
COPY --from=server-deps --chown=node:node /app/modules ./modules
COPY --from=server-deps --chown=node:node /app/verticals ./verticals
COPY --from=server-deps --chown=node:node /app/localization ./localization
COPY --from=server-deps --chown=node:node /app/integrations ./integrations
COPY --from=server-deps --chown=node:node /app/apps/api ./apps/api
COPY --from=server-deps --chown=node:node /app/apps/worker ./apps/worker
# user manuals: the knowledge base of the AI assistant
COPY --from=server-deps --chown=node:node /app/docs/manual ./docs/manual
# working directory = the worker; the API next to it
WORKDIR /app/apps/worker
RUN ln -s /app/apps/api /app/apps/worker/api
USER node
EXPOSE 3001
ENTRYPOINT ["/sbin/tini", "--"]
# API: api/dist/main.js · worker: dist/main.js · CLI: api/dist/cli/{migrate,create-admin,seed-demo}.js
CMD ["node", "--enable-source-maps", "api/dist/main.js"]

FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
RUN apk add --no-cache tini
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "apps/web/server.js"]
