# Web client (Next.js standalone). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t vic-web .
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 CI=1

FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/web/package.json apps/web/
RUN npm ci -w @vic/web -w @vic/contracts --include-workspace-root

FROM deps AS build
COPY packages/contracts packages/contracts
COPY apps/web apps/web
RUN npm run build -w @vic/contracts && npm run build -w @vic/web

FROM base AS runtime
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
# API_INTERNAL_URL (server-side proxy target) and API_PUBLIC_URL (browser WebSocket URL) are read at runtime.
CMD ["node", "apps/web/server.js"]
