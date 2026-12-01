# Architecture

## Service boundary

Three runtimes, one owner of data:

- **Web client** (Next.js): sign-in, practice setup, the live interview room (LiveKit client SDK), reports and metrics. It talks to the API through a same-origin proxy (`/api/*`), so the refresh-token cookie stays first-party, and opens a socket.io connection to the API for live events.
- **Voice agent** (Python, LiveKit Agents): joins each interview room as the interviewer. It owns audio and conversation logic and nothing else. It holds no database credentials; everything it needs comes from `/internal/*` routes authenticated with a service token.
- **API and workers** (NestJS, one image, `APP_ROLE=api|worker|all`): the only component that reads or writes Postgres, Redis and Qdrant. Workers consume BullMQ queues for ingestion, scoring and maintenance and scale independently.

## Flow of one voice turn

```mermaid
sequenceDiagram
  participant U as Browser
  participant LK as LiveKit
  participant A as Agent
  participant API
  participant Q as Qdrant
  participant DB as Postgres
  U->>LK: speech (WebRTC)
  LK->>A: audio
  A->>A: VAD + turn detector decide the user finished; STT final transcript
  A-->>API: caption event (interim text, relayed to the browser)
  A->>API: POST /internal/retrieve {sessionId, turnIndex, query}
  API->>Q: filtered search (userId from the session, never from the agent)
  Q-->>API: chunks
  API-->>A: 3-5 chunks with source metadata (retrieval stashed for turn N)
  A->>A: LLM streams the reply; TTS starts on the first sentence
  A->>LK: audio
  LK->>U: interviewer speech
  A->>API: POST /internal/events [turn N-1 USER, turn N INTERVIEWER + stage timings]
  API->>DB: upsert Turn, TurnMetric, RetrievalLog in one transaction
  API-->>U: turn event over WebSocket (via Redis pub/sub)
```

On session end the API moves the session to `ENDING` and enqueues a scoring job (deterministic job id, short delay so in-flight events land first). The scoring worker judges the transcript and, in one interactive transaction, re-checks the status, writes the scorecard and marks the session `COMPLETED` with its `endedAt`. A summary with weak topics is then written to `session_memory`.

## Session state machine

```
ACTIVE --end requested--> ENDING --scored | scoring failed--> COMPLETED
ACTIVE | ENDING --abandon (no answers, agent failures, stale)--> ABANDONED
```

Transitions are applied with conditional updates (`updateMany where status in (...)`), so concurrent end requests from the browser, the agent and the sweeper are safe and idempotent. A maintenance job ends sessions left `ACTIVE` past their time limit and re-queues scoring for sessions stuck in `ENDING`.

## Data model (Prisma)

The schema is in [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma). It follows the project plan, with these additions:

| Addition | Why |
|---|---|
| `RefreshToken` (hashed, family id, `replacedBy`) | Rotation with reuse detection |
| `InterviewTarget` | The "interview target" in the user flow; sessions copy its role, company, track and type |
| `RoleTrack` enum on targets and sessions | Filters the question bank by software / AI-ML / data |
| `SessionStatus.ENDING` | Makes "ended, scoring in progress" explicit instead of overloading `ACTIVE` |
| `Document.storageKey`, `contentHash`, `error`, `targetId` | Re-ingestion of identical content is a no-op; failures carry a reason; JDs belong to one target |
| `Turn.questionId` | Links an interviewer turn to the bank question it asked (judge hints, cross-session de-duplication) |
| `TurnMetric` usage columns | Cost per session |
| `RetrievalLog.mode`, `timedOut` | Retrieval analytics by configuration |
| `Scorecard.fillerWordCount`, `wordsPerMinute` | Speaking analytics |
| `EvalRun` + `InterviewSession.evalRunId` | Evaluation runs tag their sessions; percentiles are computed per run |

Design notes from the plan, all implemented: `Turn` is unique on `(sessionId, index)` so agent retries upsert; `TurnMetric` is a narrow one-to-one table for latency scans; `RetrievalLog` powers RAG analytics without extra logging; `Scorecard.rubric` is `Json` while dimensions evolve; sessions are indexed on `(userId, startedAt)` for trends; finalization runs in one interactive transaction.

## Retrieval (Qdrant)

| Collection | Contents | Payload filters |
|---|---|---|
| `question_bank` | 84 curated questions (topic, difficulty, interview types, tracks, follow-ups; rubrics stay in the API) | `interviewTypes`, `tracks`, `questionId` |
| `user_context` | Resume, job description and notes chunks | `userId`, `documentId`, `kind`, `targetId` |
| `session_memory` | One summary per scored session with weak topics | `userId`, `sessionId` |

Each point carries a named dense vector and a named sparse vector (hashed terms with sublinear TF; Qdrant applies IDF), so `dense`, `hybrid` (both, fused with reciprocal rank fusion inside Qdrant) and `hybrid_rerank` (hybrid candidates reranked by an LLM) run on the same data. Point ids are UUIDv5 of `(documentId, chunkIndex)`; re-ingestion deletes the document's points and upserts the new set.

Keeping retrieval inside the latency budget: the session context (resume and JD highlights, weak areas, the first question) is prefetched when the session is created; query embeddings are cached in Redis; the next bank question is fetched in the background while the candidate is still answering; every retrieval has a hard timeout after which the agent continues without context.

## Voice agent

`InterviewerAgent` exposes three tools: `retrieve_context(query, collection)`, `next_question(topic?)` and `end_interview(reason)`. Per-message metrics from LiveKit (`transcription_delay`, `llm_node_ttft`, `tts_node_ttfb`, `e2e_latency`) become the turn's stage timings; the agent adds retrieval time, token and character usage, and the bank question id. Events are delivered in order, in batches, at least once: on API failure they are kept in memory, spilled to a JSONL file and retried with backoff.

Failure behaviour: provider errors produce a short recovery line ("Sorry, could you repeat that?"); after `MAX_CONSECUTIVE_FAILURES` consecutive unrecoverable errors the agent ends the session with reason `error` and the API marks it `ABANDONED`, which the browser shows. A pipeline that cannot start at all (for example, a missing provider key) is reported the same way.

## LLM provider layer

The API's judge and reranker sit behind one `LlmBackend` interface with three implementations: `anthropic` (Claude with structured outputs), `openai_compatible` (any OpenAI-compatible host; Groq's free tier by default) and `fake` (a deterministic heuristic for development and CI). The agent picks its interviewer model the same way (`LLM_PROVIDER_AGENT`).

OpenAI-compatible hosts do not share one structured-output feature, so the `openai_compatible` judge asks for JSON mode, puts the JSON Schema in the prompt, retries malformed output and waits out `429` responses using `Retry-After`; the rubric check then maps a dimension label such as "Complexity analysis" back to its key and rejects anything that is not a rubric dimension. On the agent side, free tiers needed two adjustments, both measured on Groq:

- Some hosted chat templates (Qwen on Groq) reject a request with no user message, which is what the interviewer's opening line is. A placeholder user turn is added to the copy sent to the provider; the session history and transcript are unchanged.
- Every reply resends the whole prompt, so on an 8,000 tokens/minute limit prompt size decides latency. `PROMPT_BUDGET=compact` trims document excerpts and `LLM_HISTORY_ITEMS` sends only recent conversation (LiveKit's `truncate` keeps the instructions and never splits a tool call from its result). A late-interview reply went from ~5,900 to ~1,700 prompt tokens.

## Conduct guardrail

`InterviewerAgent.on_user_turn_completed` runs after each candidate turn and before the LLM replies. `conduct.detect_abuse` matches abuse aimed at the interviewer (insults, threats, sexual harassment) and ignores casual profanity and reported speech. On a match it raises `StopResponse`, so the LLM never answers. The runtime then:

1. interrupts any speech in progress
2. says the fixed `CONDUCT_END_LINE`
3. sends `session_end` with reason `conduct`

For subtler cases the prompt tells the model to call `end_interview` with reason `conduct`, which follows the same path. The API closes these sessions as `ABANDONED` with `endReason = "conduct"` and never enqueues scoring.
