# Deployment

The stack is four images built by CI (`ghcr.io/<owner>/<repo>/{api,web,agent}`; the worker uses the API image) plus managed services.

## Recommended shape

| Component | Where |
|---|---|
| Postgres | Managed Postgres 15+ (Neon, Supabase, RDS, Cloud SQL) |
| Redis | Managed Redis 7 with persistence (Upstash, ElastiCache, Redis Cloud) |
| Qdrant | Qdrant Cloud, or the `qdrant/qdrant` image with a persistent volume |
| Media | LiveKit Cloud (simplest), or self-hosted LiveKit with a public IP and UDP 50000-60000 open |
| API | `vic-api` with `APP_ROLE=api`, 1+ replicas behind HTTPS |
| Worker | `vic-api` with `APP_ROLE=worker`, scale by queue depth |
| Agent | `vic-agent`, scale by concurrent sessions (LiveKit balances jobs across workers) |
| Web | `vic-web`, behind the same domain as the API or with `API_INTERNAL_URL` pointing at it |

## Steps

1. Create the managed services and note their URLs.
2. Run migrations once per release: `docker run --rm -e DATABASE_URL=... ghcr.io/<owner>/<repo>/api npx prisma migrate deploy`.
3. Configure secrets in your platform's secret manager (never in the repo): `JWT_ACCESS_SECRET`, `AGENT_SERVICE_TOKEN`, `LOG_HASH_SALT`, `LIVEKIT_API_KEY/SECRET`, provider keys.
4. API and worker environment: `DATABASE_URL`, `REDIS_URL`, `QDRANT_URL` (+ `QDRANT_API_KEY`), `LIVEKIT_URL` (https API URL of your LiveKit project), `LIVEKIT_PUBLIC_URL` (its `wss://` URL), `CORS_ORIGIN` (the web origin), `COOKIE_SECURE=true`, `REFRESH_COOKIE_PATH=/api/auth`, `UPLOAD_DIR` on a persistent volume (or swap `FileStorageService` for object storage), `OTEL_EXPORTER_OTLP_ENDPOINT` if you run a collector.
5. Agent environment: `LIVEKIT_URL` (`wss://`), `LIVEKIT_API_KEY/SECRET`, `VIC_API_URL` (internal URL of the API), `AGENT_SERVICE_TOKEN`, provider keys, and pipeline settings (`STT_PROVIDER`, `TTS_PROVIDER`, `INTERVIEWER_MODEL`, endpointing delays).
6. Web environment: `API_INTERNAL_URL` (API URL reachable from the web container) and `API_PUBLIC_URL` (API URL reachable from browsers, for the WebSocket).
7. Point Prometheus at `api:4000/metrics` and `worker:4001/metrics` (keep `/metrics` on a private network) and import `infra/grafana/dashboards/rileyhire.json`.

## Single-VPS option

`docker compose up -d` works on a VPS for a demo. Change `infra/livekit/livekit.yaml` to `use_external_ip: true` (or set `node_ip` to the public IP), open TCP 7880-7881 and UDP 7882, put the web and API behind a TLS reverse proxy (Caddy or nginx), and set `COOKIE_SECURE=true`. Browsers require HTTPS for microphone access on non-localhost origins.
