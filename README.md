# RileyHire

Practise interviews out loud with **Riley**, a real-time AI voice interviewer. Riley asks questions grounded in your resume, the job description and a curated question bank, follows up on what you actually said, and handles interruptions. When you finish, an LLM judge scores the transcript against a fixed rubric. A dashboard tracks your scores and weak areas across sessions, along with the system's own per-stage latency and retrieval quality.

It is built as a production-style system, not a thin API wrapper:
- a NestJS + Prisma API that owns all data
- BullMQ workers
- Qdrant hybrid retrieval
- a Python LiveKit voice agent
- OpenTelemetry, Prometheus and Grafana
- integration tests against real databases
- an evaluation harness that measures latency, retrieval quality and judge reliability

The default setup runs entirely on **free tiers**.

## What it does

1. **Set a target.** Sign up and create an interview target: role, company, track (software, AI/ML, data) and type (behavioral, DSA discussion, project deep-dive).
2. **Add your documents.** Upload a resume (PDF, DOCX, TXT, MD) and paste a job description. A worker parses them, chunks them by structure, embeds the chunks and indexes them in Qdrant.
3. **Start a spoken interview.** The browser joins a LiveKit room and Riley joins as the interviewer. Riley introduces itself, asks four to six main questions, follows up, and looks up your resume or the question bank through tools mid-conversation. It stops at the time limit.
4. **Watch it live.** Captions appear as you speak. Every turn records its stage timings: speech-to-text, retrieval, LLM first token, first audio, and end to end.
5. **Get scored.** At the end, a scoring worker sends the transcript to the judge and validates its output against the rubric. It computes the overall score from the dimension scores, then writes the scorecard (strengths, improvements, weak topics, filler words, speaking pace).
6. **Track progress.** Score trends and weak areas are shown per user, along with p50/p95 latency per pipeline and stage and retrieval health. Past weak areas feed into the next interview.

## Models

| Role | Default (free tier) | Alternatives (one setting each) | Runs |
|---|---|---|---|
| Speech-to-text | **Deepgram Nova-3**, streaming with interim results | OpenAI `gpt-4o-mini-transcribe`; self-hosted Whisper (faster-whisper) via `STT_BASE_URL` | Deepgram cloud |
| Text-to-speech (Riley's voice) | **Deepgram Aura-2** (`aura-2-thalia-en`) | OpenAI `gpt-4o-mini-tts`; self-hosted Kokoro via `TTS_BASE_URL` | Deepgram cloud |
| Interviewer LLM (Riley) | **Qwen 3.8 27B** on Groq, thinking off | Claude Opus 5.5 (effort `low`); any OpenAI-compatible host | Groq cloud |
| Judge (scorecards) | **gpt-oss-120b** on Groq, JSON mode + schema validation | Claude Opus 5.5 with structured outputs | Groq cloud |
| Reranker (`hybrid_rerank` mode only) | **gpt-oss-20b** on Groq | Claude Opus 5.5 | Groq cloud |
| Embeddings | **all-MiniLM-L6-v2** (q8 ONNX, 384 dims, transformers.js) | OpenAI or Voyage embeddings | In-process, in the API |
| Keyword retrieval | Hashed term-frequency sparse vectors, IDF applied by Qdrant (BM25-style) | | Qdrant |
| Voice activity detection | **Silero VAD** | | In the agent |
| End-of-turn detection | **LiveKit multilingual turn detector** (small transformer over the live transcript) | VAD-only or STT endpointing | In the agent |
| Speech-to-speech arm (experiment) | | OpenAI `gpt-realtime` (paid) | OpenAI cloud |

Groq's free limits apply per model, so the interviewer, judge and reranker each use a different model. See [Running on free tiers](#running-on-free-tiers) for what that changed.

## Architecture

```mermaid
flowchart LR
  B["Web client<br/>Next.js 16 · mic · live captions"]
  LK["LiveKit server<br/>WebRTC media"]
  AG["Voice agent: Riley (Python)<br/>Silero VAD · turn detector<br/>Deepgram STT → LLM → Deepgram TTS<br/>tools: retrieve_context · next_question · end_interview"]
  subgraph API["NestJS 12 API and workers"]
    R["REST + WebSocket<br/>auth · targets · documents · sessions<br/>analytics · /internal agent routes"]
    IW["Ingestion worker<br/>parse · chunk · embed (MiniLM)"]
    SW["Scoring worker<br/>LLM judge · rubric · scorecard"]
  end
  PG[("PostgreSQL 17<br/>Prisma 7")]
  RD[("Redis 7.4<br/>BullMQ · live state · pub/sub · cache")]
  QD[("Qdrant 1.20<br/>question bank · resume/JD · session memory")]
  LLM["Groq (or Claude)<br/>interviewer · judge · reranker"]
  DG["Deepgram<br/>STT · TTS"]
  B <-- "WebRTC audio" --> LK
  LK <-- "audio" --> AG
  B -- "REST · WebSocket (same-origin proxy)" --> R
  AG -- "turn events · retrieve · next question<br/>(service token)" --> R
  AG --> DG
  AG --> LLM
  SW --> LLM
  R --> PG
  R --> RD
  R --> QD
  IW --> QD
  SW --> PG
```

**One voice turn:**
1. Your speech reaches the agent through LiveKit.
2. Silero VAD and the turn detector decide when you have finished, while Deepgram streams the transcript.
3. Riley's LLM replies, optionally calling a tool first: search your documents (dense + sparse, fused with RRF inside Qdrant) or fetch the next bank question. Deepgram turns the reply into speech as it streams.
4. The agent posts the turn and its stage timings to the API. The API stores them in Postgres and pushes captions to the browser over WebSocket (through Redis pub/sub).

**Boundaries:**
- **Data access.** Only the API touches the databases. The agent has no database credentials and reaches data through `/internal/*` routes guarded by a service token, so auth, validation and idempotency live in one place.
- **Resumable state.** Interview state lives in Redis through the API, so a restarted agent resumes the session.
- **Shared contracts.** The browser, API and agent share zod contracts, exported to JSON Schema for the agent's contract tests.

More detail, including the data model, session state machine and LLM provider layer, is in [docs/architecture.md](docs/architecture.md).

## Tech stack

| Layer | Technology |
|---|---|
| Web | Next.js 16, React 19, Tailwind CSS 4 (token-based design system, light and dark themes), Inter, Lucide icons, Recharts 3, LiveKit Components |
| API and workers | NestJS 12 (ESM), Prisma 7, PostgreSQL 17, BullMQ 5, Redis 7.4, socket.io, zod 4, argon2id |
| Retrieval | Qdrant 1.20 (named dense + sparse vectors, RRF fusion), transformers.js |
| Voice | LiveKit server 1.13, LiveKit Agents 1.9 (Python 3.11), Deepgram, Groq / Anthropic |
| Observability | OpenTelemetry, Prometheus 3, Grafana 13, Jaeger 2, pino |
| Delivery | Docker Compose (12 services), GitHub Actions, k6 |

## Quick start

You need **Docker Desktop** and two free keys: [Deepgram](https://console.deepgram.com) (sign-up credit, covers both speech-to-text and text-to-speech) and [Groq](https://console.groq.com) (free tier). Neither needs a card.

```bash
git clone https://github.com/Anshul1734/RileyHire.git
cd RileyHire
cp .env.example .env            # PowerShell: Copy-Item .env.example .env
```

Edit `.env`:

1. **Secrets.** Replace `JWT_ACCESS_SECRET`, `AGENT_SERVICE_TOKEN` and `LOG_HASH_SALT` with random values. Generate each one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. **Keys.** Paste your keys into `DEEPGRAM_API_KEY` and `LLM_API_KEY`.

Everything else is already set for the free tier. Then:

```bash
docker compose up --build -d                                  # first build: ~10-20 minutes
docker compose exec api node dist/cli/main.js seed --force    # optional demo user (--force: containers run in production mode)
```

Open http://localhost:3000. To start an interview:
1. Sign in, or use the demo account `demo@vic.dev` / `demo-password-123`.
2. Open **Practice**, choose the **Cascade** pipeline and click **Start interview**.
3. Allow the microphone. Headphones stop Riley from hearing itself.

| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| API | http://localhost:4000 (`/health/ready`, `/metrics`) |
| Grafana | http://localhost:3002 (dashboard "RileyHire") |
| Prometheus | http://localhost:9090 |
| Jaeger (traces) | http://localhost:16686 |

The seed's four past sessions are synthetic sample data (judge model `seed-demo`), so the dashboard is not empty. They are never used in measured results.

**Without any keys**, everything except live voice still runs. Set `LLM_PROVIDER=fake` to use a deterministic heuristic judge; embeddings already run locally.

To use **Claude** instead of Groq, uncomment the alternative block in `.env.example` and set `ANTHROPIC_API_KEY`. In that mode:
- the interviewer uses effort `low` to keep time-to-first-token down
- the judge uses structured outputs
- prompt caching makes the full prompt budget affordable

## Running on free tiers

The first live interviews ran on Deepgram plus Groq's free tier. They exposed three provider quirks, each fixed and covered by tests:

- **Opening turn rejected.** Riley speaks first, so its opening request has no user message, and Qwen's chat template on Groq rejects that ("No user query found in messages"). The agent adds a placeholder user turn to the copy sent to the provider; the transcript is unchanged.
- **Tokens-per-minute limit.** Every reply resends the whole prompt. Late in an interview a reply sent **~5,900 prompt tokens**, and replies waited **up to 18 s** behind Groq's 8,000 tokens/minute limit. `PROMPT_BUDGET=compact` trims document excerpts and `LLM_HISTORY_ITEMS=12` sends only recent conversation. That brought the same reply to **~1,700 tokens**, measured on the same model. Main questions still never repeat, because the API tracks which ones were asked.
- **Judge output format.** The gpt-oss judge sometimes wrote rubric labels ("Structure") instead of keys (`structure`). The rubric check now maps labels and case variants back to keys and still rejects unknown dimensions.

When the model was not waiting on the rate limit, stage timings in that run were:

| Stage | Time |
|---|---|
| Speech-to-text | 0.4–0.66 s |
| LLM first token | 0.36 s |
| First audio | 0.33 s |

These come from single sessions, not a benchmark. Use the replay harness below for p50/p95.

## Configuration

| Setting | Values | Notes |
|---|---|---|
| `LLM_PROVIDER` / `LLM_PROVIDER_AGENT` | `openai_compatible`, `anthropic`, `fake` (API only) | Judge and reranker / interviewer |
| `LLM_BASE_URL`, `LLM_API_KEY` | Groq by default | Gemini, OpenRouter or a local Ollama work the same way |
| `INTERVIEWER_MODEL`, `JUDGE_MODEL`, `RERANK_MODEL` | Model ids | `LLM_REASONING_EFFORT=none` turns Qwen's thinking off (~0.2 s to first token) |
| `PROMPT_BUDGET`, `LLM_HISTORY_ITEMS` | `compact` / `12` on free tiers | `full` / `0` with Claude |
| `STT_PROVIDER`, `TTS_PROVIDER` | `deepgram`, `openai` | With `*_BASE_URL`, point at self-hosted faster-whisper or Kokoro |
| `EMBEDDING_PROVIDER` | `local`, `openai`, `voyage`, `hash` | Changing it changes vector size: run `node dist/cli/main.js reindex` |
| `RETRIEVAL_MODE` | `dense`, `hybrid`, `hybrid_rerank` | Hard timeout `RETRIEVAL_TIMEOUT_MS` (350 ms), after which Riley continues without context |
| `MIN_ENDPOINTING_DELAY`, `MAX_ENDPOINTING_DELAY` | Seconds | Turn-detection experiment knobs |

All settings are validated at startup (zod in the API, a typed settings object in the agent) and documented in [`.env.example`](.env.example).

## Evaluation and results

The harness in [`eval/`](eval/README.md) turns the app into evidence. Everything is computed from data the app already stores, and every number is reported with the setup it was measured on.

| Experiment | Command |
|---|---|
| Retrieval quality: dense vs hybrid vs hybrid + rerank (recall@k, MRR, latency) on 52 labelled queries | `python -m vic_eval.retrieval_eval --setup "..."` |
| Cascade vs speech-to-speech, hosted vs self-hosted STT, turn-detection thresholds: 16 scripted spoken scenarios replayed through LiveKit | `python -m vic_eval.replay --pipelines CASCADE --repeats 3 --label ... --setup ...` |
| Judge reliability: agreement with your manual scores on ~20 sessions | `python -m vic_eval.judge_agreement eval/manual_scores.csv` |
| Results table, latency chart and this README section | `python -m vic_eval.report` |

<!-- RESULTS:START -->
**Voice pipeline** (latency, barge-in, turn detection, WER, task success, cost): not measured yet. Run `python -m vic_eval.replay` with provider keys, then `python -m vic_eval.report`.

**Retrieval** (labelled set, `python -m vic_eval.retrieval_eval`):

| Mode | Recall@1 | Recall@3 | Recall@5 | MRR | p50 latency | p95 latency |
|---|---|---|---|---|---|---|
| dense | 0.90 | 0.94 | 0.98 | 0.93 | 3 ms | 4 ms |
| hybrid | 0.90 | 0.98 | 1.00 | 0.95 | 4 ms | 6 ms |

52 labelled queries; embeddings `local:Xenova/all-MiniLM-L6-v2`, rerank `openai_compatible`; setup: Windows 11 laptop, Docker Desktop (WSL2); API, Postgres 17, Redis 7.4 and Qdrant 1.20.2 in containers; local all-MiniLM-L6-v2 (q8 ONNX) embeddings; measured 2026-12-01 10:13.
<!-- RESULTS:END -->

Hybrid retrieval is the default. Across two runs on the current stack, compared with dense search, it raised:

- recall@3 from 0.94 to 0.98
- recall@5 from 0.98 to 1.00
- MRR from 0.93 to 0.95–0.96

The cost is about 1 ms. Hybrid scores move slightly between runs because the sparse half weights terms by IDF across the whole collection, so other users' documents shift them. An earlier run on a smaller corpus measured recall@3 = 1.00.

Latency depends on network, provider load and hardware, so compare runs made on the same setup, and run each scenario several times (`--repeats`).

## Testing

| Level | What | Command |
|---|---|---|
| Unit (API, 58 tests) | Chunking, sparse vectors, rubric validation and label mapping, overall-score maths, session state machine, judge backend (JSON mode, retries, rate limits), embedding cache codec, contract/enum sync | `npm test -w @vic/api` |
| Unit (contracts, 7 tests) | Agent event contract bounds, credential normalisation, filler-word and word counts | `npm test -w @vic/contracts` |
| Integration (21 tests) | Every API flow against real Postgres, Redis and Qdrant after `prisma migrate deploy`. See the list after this table. | `npm run test:integration` (Testcontainers, or `INTEGRATION_*` URLs) |
| Agent and contract (56 tests) | Payloads validate against JSON Schema exported from the API's zod schemas; turn indexing and stage timings; buffered event delivery with disk spill; pacing; prompt fencing; provider adapters (opening turn, history window, compact prompt); conduct guardrail (20 abuse and non-abuse phrasings, reply cancelled before the LLM) | `pytest apps/agent/tests` |
| Eval harness (9 tests) | Recall, MRR, percentiles (matching Postgres), WER, correlations, barge-in and cost; scenarios, labelled set, task-success rules, report rendering | `pytest eval/tests` |
| Voice end to end | Scripted audio through a LiveKit room, with assertions on transcript and metrics | `python -m vic_eval.replay` |
| Load | Concurrent sessions and ingestion bursts | `k6 run load/k6/api-load.js` |
| Migrations | Migrations match the schema (no drift) | `npm run db:check -w @vic/api` (needs `SHADOW_DATABASE_URL`) |

The integration suite covers:
- auth rotation and reuse detection, and rate limits
- ingestion idempotency, plus user and target scoping of vectors
- agent-event idempotency and WebSocket captions
- the scoring transaction and analytics percentiles
- conduct-ended sessions are closed without scoring
- Prometheus output and delete-my-data

CI (GitHub Actions) runs on every push. It runs lint, typechecks, unit tests and builds, then the integration suite against service containers, the migration drift check and the Python suites. On `main` it also builds container images and pushes them to GHCR.

## Observability

- **Tracing.** OpenTelemetry runs in the API (HTTP, Express, Prisma, ioredis) and in the agent. The session's `traceparent` travels in the agent dispatch, so one trace spans the token request, agent turns, retrieval calls and database writes. Traces go to Jaeger.
- **Metrics.** Prometheus histograms cover turn latency per stage and pipeline, retrieval latency by collection and mode, and HTTP latency by route. Counters cover barge-ins, LLM tokens, agent events, job outcomes and session transitions.
- **Dashboards.** A provisioned Grafana board shows latency percentiles against the 800 ms budget, the stage breakdown, retrieval, queue health and error rates.
- **Logs.** All logs are structured JSON with the session id and a salted hash of the user id. Credentials, cookies and document text are redacted.

## Safety: conduct guardrail

Riley ends the interview immediately if the candidate becomes abusive. Two layers handle this:

1. **Rules, checked before any reply.** When the candidate finishes a turn, and before the LLM is asked to answer, a rule-based detector looks for abuse aimed at the interviewer: insults ("you're useless"), threats and sexual harassment. On a match:
   - the LLM reply is cancelled
   - Riley says one fixed closing line, which is never LLM-generated and so cannot be manipulated
   - the session ends

   Casual swearing ("damn, I forgot the complexity") and quoted speech in a story ("my manager told me I was useless") do not trigger it.
2. **Model judgement for subtler cases.** Riley is told to call `end_interview` with reason `conduct` for hateful, threatening or sexually inappropriate remarks the rules miss. Ordinary frustration or nervousness does not count as abuse.

Tested live on Groq's Qwen 3.8 27B:

| Candidate said | Rules matched? | Result |
|---|---|---|
| A hateful remark | No | Model ended the interview |
| A sexist remark | No | Model ended the interview |
| A frustrated answer | No | Riley stayed calm and continued |
| A normal answer | No | Riley continued |

A session ended for conduct is closed as `ABANDONED` with reason `conduct` and is never sent to the judge. Its report page explains why it ended.

## Security and privacy

- **Accounts and tokens.**
  - Passwords are hashed with argon2id.
  - Access tokens last 15 minutes.
  - Refresh tokens are httpOnly and rotated on every use. Reusing an old one revokes the whole token family.
  - Auth routes have Redis-backed rate limits.
- **Agent routes.** `/internal/*` accepts only the agent's service token, checked with a constant-time comparison. Every Postgres and Qdrant query is scoped by user id on the server; the agent supplies only a session id, which the API resolves.
- **Untrusted text.** Uploaded documents and transcripts are treated as untrusted LLM input. They are fenced and labelled as reference material in prompts, and Riley's three tools cannot act outside the session.
- **Your data.** Transcripts are stored; audio is not recorded. `DELETE /users/me` removes your database rows, vectors, uploaded files and live session state. Secrets come only from the environment.

## API

| Method and path | Purpose |
|---|---|
| `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` | Account and tokens |
| `GET/PATCH/DELETE /users/me` | Profile, settings, delete my data |
| `POST/GET/DELETE /targets` | Interview targets |
| `POST /documents`, `GET /documents`, `POST /documents/:id/reingest`, `DELETE /documents/:id` | Upload a resume or job description, ingestion status |
| `POST /sessions`, `GET /sessions`, `GET /sessions/:id`, `POST /sessions/:id/join`, `POST /sessions/:id/end` | Create (returns a LiveKit join token), list, transcript + timings + scorecard, rejoin, end |
| `GET /analytics/trends`, `/analytics/latency`, `/analytics/summary`, `/analytics/retrieval` | Score trends, p50/p95 per pipeline and stage, retrieval health |
| `POST/PATCH/GET /eval-runs` | Evaluation runs |
| `POST /retrieval/search`, `GET /retrieval/config` | Search your own data (used by the benchmark) |
| `POST /internal/events`, `/internal/retrieve`, `/internal/next-question` | Agent events and tools (service token) |
| `GET /internal/sessions/:id/context`, `PUT /internal/sessions/:id/state` | Prefetched context and resumable state (service token) |
| `GET /health/live`, `/health/ready`, `/metrics` | Probes and Prometheus |
| WebSocket `/realtime` | `join {sessionId}`, then `caption`, `turn`, `agent_state`, `session_status`, `scorecard_ready` |

## Project structure

```
RileyHire/
├── apps/
│   ├── api/                      NestJS 12 API and BullMQ workers (one image; APP_ROLE=api | worker | all)
│   │   ├── prisma/               schema.prisma and SQL migrations
│   │   ├── src/
│   │   │   ├── config/           zod-validated environment
│   │   │   ├── common/           auth guard, Prisma, Redis, metrics, logging, rate limiting, storage, tracing
│   │   │   ├── modules/
│   │   │   │   ├── auth, users, targets, documents     accounts, interview targets, uploads
│   │   │   │   ├── sessions, agent-events, realtime     lifecycle and LiveKit tokens, agent events, WebSocket
│   │   │   │   ├── ingestion, embeddings, vector        parse → chunk → embed → Qdrant (dense + sparse)
│   │   │   │   ├── retrieval, question-bank             dense / hybrid / rerank search, 84-question bank
│   │   │   │   ├── llm, scoring                         judge and reranker backends, rubrics, scorecards
│   │   │   │   └── analytics, queues, health            percentiles and trends, BullMQ, probes
│   │   │   └── cli/              seed, reindex, sync-question-bank
│   │   └── test/                 integration tests against real Postgres, Redis and Qdrant
│   ├── web/                      Next.js 16 client
│   │   └── src/
│   │       ├── app/              landing page, login, register, dashboard, targets (Practice),
│   │       │                     interview/[id] (focus-mode room), sessions, sessions/[id] (report),
│   │       │                     metrics, settings, api/[...path] (same-origin proxy)
│   │       ├── components/       design system (ui.tsx), sidebar shell, Riley voice orb, charts, transcript
│   │       └── lib/              API client, auth, realtime socket, theme (light/dark/system), formatting
│   └── agent/                    Python LiveKit voice agent (Riley)
│       ├── src/interviewer/      agent and its 3 tools, pipelines and provider adapters, prompts, runtime,
│       │                         pacing, turn tracker, event sender, API client, telemetry
│       └── tests/
├── packages/contracts/           shared zod schemas, JSON Schema export for the agent's contract tests
├── eval/                         vic_eval: retrieval benchmark, spoken-scenario replay, judge agreement, report
├── data/                         question bank (84 questions with rubric hints), sample resume / JD / notes,
│                                 52 labelled retrieval queries, 16 scripted interview scenarios
├── infra/                        LiveKit, Prometheus and Grafana (provisioned dashboard) configuration
├── load/k6/                      load test
├── docs/                         architecture.md, deployment.md
├── .github/workflows/ci.yml      lint, typecheck, tests, integration, migration drift, images
├── docker-compose.yml            the full stack (12 services)
└── .env.example                  every setting, free-tier defaults
```

## Deployment

The whole stack deploys on free tiers. The full walkthrough is in [docs/deployment.md](docs/deployment.md).

| Piece | Platform | Config |
|---|---|---|
| Web app | **Vercel** | Root Directory `apps/web`; `API_INTERNAL_URL`, `API_PUBLIC_URL` |
| API + workers + Redis | **Render** (free web service + Key Value) | [`render.yaml`](render.yaml) Blueprint |
| Postgres | **Neon** | `DATABASE_URL` |
| Vectors | **Qdrant Cloud** | `QDRANT_URL`, `QDRANT_API_KEY` |
| Media + voice agent | **LiveKit Cloud** | `lk agent create` from `apps/agent` with [`agent.secrets.example`](apps/agent/agent.secrets.example) |

The same images also run on any container platform or a single VPS with Docker Compose.

## Design decisions

- **Python agent, TypeScript API.** Speech tooling is strongest in Python and Prisma in TypeScript. The service boundary is explicit and contract-tested.
- **NestJS** for modules, dependency injection, guards and pipes. Validation uses zod schemas shared with the web client.
- **Cascade by default, speech-to-speech as an experiment.** Both run through the same agent class and events, so the comparison is fair.
- **Provider-agnostic LLM layer.** The judge, reranker and interviewer run on Claude or any OpenAI-compatible host. The project was developed and tested live on free tiers.
- **Overall score computed by the app, never by the model.** It is derived from validated 1–5 dimension scores, so the judge cannot drift the scale.
- **Hosted speech first**, with open models behind the same configuration so the cost of self-hosting can be measured.

## Roadmap

- **Results.** Publish replay-harness p50/p95 for the free-tier and Claude setups, and judge agreement against manual scores.
- **Speech.** Add Groq-hosted Whisper as a free speech-to-text option for the hosted-vs-self-hosted comparison.
- **Deployment.** Deploy publicly, with LiveKit Cloud for media.
- **Stretch goals.** Phone dial-in via SIP, company-specific notes, prosody features, and a weakness-targeted practice plan.
