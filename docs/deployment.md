# Deployment

## Free-tier deployment (Vercel + Render + LiveKit Cloud)

Every piece below has a free plan that needs no card for this project's usage.

| Piece | Service | What runs there |
|---|---|---|
| Web app | **Vercel** (Hobby) | Next.js frontend and its same-origin `/api` proxy |
| API + workers | **Render** (free web service, Docker) | NestJS API and BullMQ workers in one process (`APP_ROLE=all`) |
| Redis | **Render Key Value** (free) | Queues, live session state, cache, pub/sub |
| Postgres | **Neon** (free) | Users, sessions, turns, metrics, scorecards |
| Vectors | **Qdrant Cloud** (free 1 GB cluster) | Question bank, resume / JD chunks, session memory |
| Media + voice agent | **LiveKit Cloud** (Build plan) | WebRTC rooms and the hosted Python agent (Riley) |
| Speech / LLM | **Deepgram** credit, **Groq** free tier | STT and TTS, interviewer and judge |

```
Browser ──HTTPS──► Vercel (Next.js) ──/api proxy──► Render (NestJS API + workers) ──► Neon, Render Key Value, Qdrant Cloud
   │                                                      ▲
   │ WebRTC audio                                         │ /internal/* (service token)
   └────────────► LiveKit Cloud ◄──── hosted agent (Riley) ┘──► Deepgram, Groq
```

Pick **US East** wherever a region is offered (Render `virginia`, Neon `us-east-1`, Qdrant `us-east`): Groq and Deepgram are in the US, and keeping the API next to its databases matters more than distance to the browser, because audio goes through LiveKit's nearest edge.

### 1. Neon (Postgres)

1. Create a project at [neon.tech](https://neon.tech), region **AWS US East (N. Virginia)**.
2. Copy the connection string (Dashboard → Connect). It looks like
   `postgresql://user:password@ep-xxx.us-east-1.aws.neon.tech/neondb?sslmode=require`. This is `DATABASE_URL`.

### 2. Qdrant Cloud (vectors)

1. Create a free cluster at [cloud.qdrant.io](https://cloud.qdrant.io), region US East.
2. Copy the cluster URL (`https://<id>.us-east-…cloud.qdrant.io:6333`) and create an API key. These are `QDRANT_URL` and `QDRANT_API_KEY`. Collections are created automatically on first start.

### 3. LiveKit Cloud (media + agent hosting)

1. Create a project at [cloud.livekit.io](https://cloud.livekit.io).
2. Settings → Keys: copy the **URL** (`wss://<project>.livekit.cloud`), **API key** and **API secret**.

### 4. Render (API, workers, Redis)

1. Push this repo to GitHub (already done if you are reading this there).
2. Render dashboard → **New → Blueprint** → select the repo. Render reads [`render.yaml`](../render.yaml) and proposes `rileyhire-api` (web service) and `rileyhire-redis` (Key Value).
3. Fill in the prompted values:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | Neon connection string |
   | `QDRANT_URL`, `QDRANT_API_KEY` | from Qdrant Cloud |
   | `LIVEKIT_URL` | `https://<project>.livekit.cloud` (note **https**) |
   | `LIVEKIT_PUBLIC_URL` | `wss://<project>.livekit.cloud` |
   | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | from LiveKit Cloud |
   | `LLM_API_KEY` | your Groq key |
   | `CORS_ORIGIN` | leave a placeholder (`https://example.com`) for now; set it after step 5 |

4. Deploy. The first build takes ~10 minutes; on start the service runs `prisma migrate deploy` and syncs the question bank. Check `https://rileyhire-api.onrender.com/health/ready` returns 200.
5. Open **rileyhire-api → Environment** and copy the generated `AGENT_SERVICE_TOKEN` (you need it in step 6).

### 5. Vercel (web)

1. [vercel.com](https://vercel.com) → **Add New → Project** → import the repo.
2. **Root Directory:** `apps/web` (framework: Next.js, detected). Leave build and install commands at their defaults; `prebuild` compiles the shared contracts package first.
3. Environment variables:

   | Key | Value |
   |---|---|
   | `API_INTERNAL_URL` | `https://rileyhire-api.onrender.com` |
   | `API_PUBLIC_URL` | `https://rileyhire-api.onrender.com` (browsers open the WebSocket here) |

4. Deploy, then copy your production URL (e.g. `https://rileyhire.vercel.app`).
5. Back in Render, set `CORS_ORIGIN` to that URL (comma-separate several if needed) and save; Render redeploys.

### 6. LiveKit Cloud agent (Riley)

1. Install the LiveKit CLI: `winget install LiveKit.LiveKitCLI` (macOS: `brew install livekit-cli`), then `lk cloud auth` and pick your project.
2. In `apps/agent`, copy `agent.secrets.example` to `agent.secrets.env` (git-ignored) and fill in `VIC_API_URL`, `AGENT_SERVICE_TOKEN` (from step 4.5), `DEEPGRAM_API_KEY` and `LLM_API_KEY`.
3. From `apps/agent`:
   ```bash
   lk agent create --secrets-file agent.secrets.env
   ```
   LiveKit Cloud builds the image from `apps/agent/Dockerfile` and starts the agent; `LIVEKIT_URL` and its keys are injected automatically. Later updates: `lk agent deploy`. Logs: `lk agent logs`.

### 7. Try it

Open your Vercel URL, create an account, upload a resume, create a target and start an interview. Allow the microphone (browsers require HTTPS, which Vercel provides).

### Free-tier behaviour to expect

- **Render sleeps after 15 minutes without traffic.** The next request wakes it in up to about a minute, so the first page load after a quiet period is slow. A free uptime monitor (for example UptimeRobot) pinging `/health/live` every 10 minutes keeps it awake; one always-on free service fits within Render's monthly free hours.
- **Render's filesystem and free Key Value are not persistent.** Uploaded files and Redis data can disappear on restart. Documents are indexed into Qdrant at upload, so interviews keep working; only "re-ingest" of an old upload needs the file again. Queued jobs in flight during a restart are lost.
- **Uploads are capped at 4 MB** (`MAX_UPLOAD_MB=4`) because Vercel's serverless proxy accepts request bodies up to 4.5 MB.
- **LiveKit Cloud Build plan:** up to 5 concurrent agent sessions and a monthly minutes allowance; hosted agents can have a short cold start.
- **Groq free tier:** limits apply per model (1,000 requests/day, 8,000 tokens/minute on the account this was tested with), which is enough for a few dozen interviews a day.
- **Qdrant Cloud free clusters** may be suspended after a long period without use; resume them from the dashboard.

## Other shapes

The stack is three images built by CI (`ghcr.io/<owner>/<repo>/{api,web,agent}`; the worker uses the API image) plus managed services, so it also runs on any container platform:

| Component | Where |
|---|---|
| Postgres | Managed Postgres 15+ (Neon, Supabase, RDS, Cloud SQL) |
| Redis | Managed Redis 7 with persistence (Redis Cloud, ElastiCache, Render Key Value paid) |
| Qdrant | Qdrant Cloud, or the `qdrant/qdrant` image with a persistent volume |
| Media | LiveKit Cloud, or self-hosted LiveKit with a public IP and UDP open |
| API | API image with `APP_ROLE=api`, 1+ replicas behind HTTPS |
| Worker | API image with `APP_ROLE=worker`, scaled by queue depth |
| Agent | agent image, scaled by concurrent sessions (LiveKit balances jobs across workers) |
| Web | web image, with `API_INTERNAL_URL` and `API_PUBLIC_URL` pointing at the API |

Run migrations once per release (`npx prisma migrate deploy` in the API image), keep secrets in the platform's secret manager, set `COOKIE_SECURE=true`, and point Prometheus at `/metrics` on a private network with the dashboard in `infra/grafana/dashboards/rileyhire.json`.

### Single VPS

`docker compose up -d` works on one VPS for a demo. Change `infra/livekit/livekit.yaml` to `use_external_ip: true` (or set `node_ip` to the public IP), open TCP 7880-7881 and UDP 7882, put the web app and API behind a TLS reverse proxy (Caddy or nginx), and set `COOKIE_SECURE=true`. Browsers require HTTPS for microphone access on non-localhost origins.
