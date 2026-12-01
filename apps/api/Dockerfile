# API and worker image (same image; APP_ROLE selects the role). Build from the repo root:
#   docker build -f apps/api/Dockerfile -t vic-api .
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 CI=1

# --- dependencies (cached until a manifest changes)
FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
RUN npm ci -w @vic/api -w @vic/contracts --include-workspace-root

# --- build
FROM deps AS build
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN npm run build -w @vic/contracts \
 && npm run db:generate -w @vic/api \
 && npm run build -w @vic/api

# --- production dependencies only (prisma CLI stays: the migrate service runs it)
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
RUN npm ci -w @vic/api -w @vic/contracts --include-workspace-root --omit=dev

# --- runtime
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    QUESTION_BANK_PATH=/app/data/question_bank/questions.jsonl \
    SAMPLES_DIR=/app/data/samples \
    UPLOAD_DIR=/data/uploads \
    TRANSFORMERS_CACHE_DIR=/data/models
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/packages/contracts/package.json packages/contracts/package.json
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/start.sh apps/api/
COPY apps/api/prisma apps/api/prisma
COPY data/question_bank data/question_bank
COPY data/samples data/samples
RUN mkdir -p /data/uploads /data/models && chown -R node:node /data
USER node
WORKDIR /app/apps/api
EXPOSE 4000 4001
HEALTHCHECK --interval=10s --timeout=3s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.APP_ROLE==='worker'?4001:4000)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# --import loads OpenTelemetry before the app so ESM modules are instrumented.
CMD ["node", "--import", "./dist/instrumentation.js", "dist/main.js"]
