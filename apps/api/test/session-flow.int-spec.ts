import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentAuth, registerUser, startApp, waitFor, type TestApp } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

async function newSession(auth: Record<string, string>, interviewType = 'BEHAVIORAL') {
  const target = await t.http
    .post('/targets')
    .set(auth)
    .send({ role: 'Backend Engineer', company: 'Acme', track: 'SOFTWARE', interviewType })
    .expect(201);
  const res = await t.http.post('/sessions').set(auth).send({ targetId: target.body.id, timeLimitMin: 10 }).expect(201);
  return res.body as { session: { id: string; status: string }; livekit: { token: string; room: string; url: string } };
}

const userTurn = (sessionId: string, index: number, text: string, at: number) => ({
  type: 'turn',
  sessionId,
  index,
  speaker: 'USER',
  text,
  startedAtMs: at,
  endedAtMs: at + 8_000,
});

const interviewerTurn = (sessionId: string, index: number, text: string, at: number, e2e: number, questionId?: string) => ({
  type: 'turn',
  sessionId,
  index,
  speaker: 'INTERVIEWER',
  text,
  startedAtMs: at,
  endedAtMs: at + 3_000,
  questionId,
  // The opening line answers nobody, so it carries no stage timings.
  metrics: e2e
    ? { sttMs: 150, retrievalMs: 40, llmFirstTokenMs: e2e - 300, ttsFirstAudioMs: 120, endToEndMs: e2e, bargeIn: false }
    : undefined,
  usage: { llmInputTokens: 900, llmOutputTokens: 30 },
});

describe('interview session lifecycle', () => {
  it('creates a session with a LiveKit token that dispatches the interviewer', async () => {
    const u = await registerUser(t, 'session');
    const { session, livekit } = await newSession(u.auth);
    expect(session.status).toBe('ACTIVE');
    const claims = JSON.parse(Buffer.from(livekit.token.split('.')[1], 'base64url').toString());
    expect(claims.video).toMatchObject({ roomJoin: true, room: livekit.room });
    expect(claims.roomConfig.agents[0].agentName).toBe('interviewer');
    expect(JSON.parse(claims.roomConfig.agents[0].metadata)).toMatchObject({ sessionId: session.id, pipeline: 'CASCADE' });

    // After a page reload the browser can get a fresh token for the same room.
    const rejoin = await t.http.post(`/sessions/${session.id}/join`).set(u.auth).expect(200);
    expect(rejoin.body.room).toBe(livekit.room);
  });

  it("scopes job-description retrieval to the session's target", async () => {
    const u = await registerUser(t, 'scoped');
    const mk = (role: string) =>
      t.http.post('/targets').set(u.auth).send({ role, track: 'SOFTWARE', interviewType: 'BEHAVIORAL' }).expect(201);
    const [a, b] = [await mk('Platform Engineer'), await mk('Data Engineer')];
    const jd = (targetId: string, text: string) =>
      t.http.post('/documents').set(u.auth).field('kind', 'JOB_DESCRIPTION').field('targetId', targetId).field('text', text).expect(201);
    await jd(a.body.id, 'Requirements: Kubernetes operators and Go platform tooling.');
    await jd(b.body.id, 'Requirements: Kubernetes-based Spark pipelines and dbt models.');
    await waitFor(async () => {
      const docs = await t.http.get('/documents').set(u.auth);
      return docs.body.length === 2 && docs.body.every((d: { status: string }) => d.status === 'READY');
    });
    const session = await t.http.post('/sessions').set(u.auth).send({ targetId: a.body.id }).expect(201);
    const res = await t.http
      .post('/internal/retrieve')
      .set(agentAuth)
      .send({ sessionId: session.body.session.id, query: 'Kubernetes requirements', collection: 'user_context', k: 5 })
      .expect(200);
    const texts = res.body.chunks.map((c: { text: string }) => c.text).join(' ');
    expect(texts).toContain('operators');
    expect(texts).not.toContain('Spark');
  });

  it('protects /internal routes with the service token, not user JWTs', async () => {
    const u = await registerUser(t, 'internal');
    const { session } = await newSession(u.auth);
    await t.http.get(`/internal/sessions/${session.id}/context`).expect(401);
    await t.http.get(`/internal/sessions/${session.id}/context`).set(u.auth).expect(401);
    await t.http.get(`/internal/sessions/${session.id}/context`).set(agentAuth).expect(200);
  });

  it('runs a full interview: context, questions, retrieval, events, scoring, analytics', async () => {
    const u = await registerUser(t, 'full');
    const { session } = await newSession(u.auth);
    const sid = session.id;

    // Live captions and turns reach the browser over the socket.
    const socket: Socket = io(`${t.baseUrl}/realtime`, { auth: { token: u.token }, transports: ['websocket'] });
    const received: { type: string }[] = [];
    socket.on('event', (e) => received.push(e));
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    const joined = await socket.emitWithAck('join', { sessionId: sid });
    expect(joined).toEqual({ ok: true });

    // The agent loads the prefetched context: an opening question is already chosen.
    const ctx = await t.http.get(`/internal/sessions/${sid}/context`).set(agentAuth).expect(200);
    expect(ctx.body.interviewType).toBe('BEHAVIORAL');
    expect(ctx.body.openingQuestions).toHaveLength(1);
    expect(ctx.body.openingQuestions[0]).not.toHaveProperty('rubric');
    expect(ctx.body.state.nextTurnIndex).toBe(0);
    expect(ctx.body.userHash).toMatch(/^[0-9a-f]{16}$/);
    const firstQ = ctx.body.openingQuestions[0].id;

    // next_question never repeats a question within the session.
    const q2 = await t.http.post('/internal/next-question').set(agentAuth).send({ sessionId: sid }).expect(200);
    const q3 = await t.http.post('/internal/next-question').set(agentAuth).send({ sessionId: sid, topic: 'conflict with a teammate' }).expect(200);
    const ids = [firstQ, q2.body.question.id, q3.body.question.id];
    expect(new Set(ids).size).toBe(3);
    expect(q3.body.mainQuestionsAsked).toBe(3);

    // The question bank is searchable as a tool, without exposing rubrics.
    const r = await t.http
      .post('/internal/retrieve')
      .set(agentAuth)
      .send({ sessionId: sid, query: 'teamwork conflict', collection: 'question_bank', k: 3 })
      .expect(200);
    expect(r.body.chunks.length).toBeGreaterThan(0);
    expect(r.body.chunks[0].source.collection).toBe('question_bank');
    expect(JSON.stringify(r.body)).not.toContain('rubric');

    // A retrieval made while producing interviewer turn 4 is logged against that turn.
    await t.http
      .post('/internal/retrieve')
      .set(agentAuth)
      .send({ sessionId: sid, turnIndex: 4, query: 'Redis caching benchmark', collection: 'user_context', k: 3 })
      .expect(200);

    const events = [
      interviewerTurn(sid, 0, 'Hi, I am Riley. Please introduce yourself.', 0, 0),
      { type: 'caption', sessionId: sid, speaker: 'USER', text: 'I am a final year', final: false },
      userTurn(sid, 1, 'I am a final year student. Um, I built backend systems in Go, you know, at my internship.', 4_000),
      interviewerTurn(sid, 2, ctx.body.openingQuestions[0].text, 13_000, 640, firstQ),
      userTurn(sid, 3, 'I disagreed about caching. I wrote a benchmark showing Redis cut p95 from 180 to 40 ms, so we used it. I learned to bring data.', 17_000),
      { type: 'agent_state', sessionId: sid, state: 'thinking' },
      interviewerTurn(sid, 4, 'How did you measure p95?', 26_000, 910, q2.body.question.id),
    ];

    const first = await t.http.post('/internal/events').set(agentAuth).send({ events }).expect(200);
    expect(first.body).toEqual({ accepted: events.length, duplicates: 0, rejected: 0 });

    // Retrying the same batch is idempotent.
    const retry = await t.http.post('/internal/events').set(agentAuth).send({ events }).expect(200);
    expect(retry.body.duplicates).toBe(5); // the five turns; captions and state are simply relayed again

    // Invalid events are rejected by schema validation.
    await t.http
      .post('/internal/events')
      .set(agentAuth)
      .send({ events: [{ ...events[2], index: -1 }] })
      .expect(400);

    await t.http
      .put(`/internal/sessions/${sid}/state`)
      .set(agentAuth)
      .send({ state: { nextTurnIndex: 5, phase: 'main', askedQuestionIds: ['ignored'], mainQuestionsAsked: 99, topicsCovered: ['conflict'], startedAtEpochMs: Date.now(), consecutiveFailures: 0 } })
      .expect(200)
      .expect((res) => {
        expect(res.body.nextTurnIndex).toBe(5);
        expect(res.body.mainQuestionsAsked).toBe(3); // API-owned: the agent cannot overwrite it
      });

    await waitFor(async () => received.some((e) => e.type === 'turn') && received.some((e) => e.type === 'caption'));

    // End the session from the browser: ENDING, then the scoring worker completes it.
    const ended = await t.http.post(`/sessions/${sid}/end`).set(u.auth).expect(200);
    expect(ended.body.status).toBe('ENDING');
    await t.http.post(`/sessions/${sid}/end`).set(u.auth).expect(200); // idempotent

    const detail = await waitFor(async () => {
      const res = await t.http.get(`/sessions/${sid}`).set(u.auth).expect(200);
      return res.body.status === 'COMPLETED' ? res.body : undefined;
    }, 30_000);
    expect(detail.turns.map((x: { index: number }) => x.index)).toEqual([0, 1, 2, 3, 4]);
    expect(detail.turns[0].metric).toBeNull();
    expect(detail.turns[4].metric.endToEndMs).toBe(910);
    expect(detail.turns[4].retrievals).toHaveLength(1);
    expect(detail.turns[4].retrievals[0].collection).toBe('user_context');
    expect(detail.scorecard.judgeModel).toBe('heuristic-v1');
    expect(detail.scorecard.rubric.dimensions).toHaveLength(6);
    expect(detail.scorecard.overall).toBeGreaterThanOrEqual(0);
    expect(detail.scorecard.fillerWordCount).toBe(2);
    expect(detail.endedAt).not.toBeNull();
    await waitFor(async () => received.some((e) => e.type === 'scorecard_ready'));
    socket.disconnect();

    // Events for a finished session are rejected so the agent drops them.
    const late = await t.http.post('/internal/events').set(agentAuth).send({ events: [userTurn(sid, 9, 'late', 90_000)] }).expect(200);
    expect(late.body.rejected).toBe(1);
    await t.http.get(`/internal/sessions/${sid}/context`).set(agentAuth).expect(409);

    // Analytics: percentiles per pipeline and trends.
    const latency = await t.http.get('/analytics/latency').set(u.auth).expect(200);
    expect(latency.body.budgetMs).toBe(800);
    const row = latency.body.rows[0];
    expect(row.pipeline).toBe('CASCADE');
    expect(row.turns).toBe(2);
    expect(row.endToEnd.p50).toBe(775); // percentile_cont interpolates between 640 and 910
    expect(row.endToEnd.p95).toBeCloseTo(896.5, 1);
    expect(row.underBudgetRate).toBe(0.5);

    const trends = await t.http.get('/analytics/trends').set(u.auth).expect(200);
    expect(trends.body.points).toHaveLength(1);
    expect(trends.body.points[0].rollingOverall).toBe(detail.scorecard.overall);
    expect(trends.body.weakestDimensions.length).toBeGreaterThan(0);

    const summary = await t.http.get('/analytics/summary').set(u.auth).expect(200);
    expect(summary.body.scored).toBe(1);
    const retrieval = await t.http.get('/analytics/retrieval').set(u.auth).expect(200);
    expect(retrieval.body.live[0]).toMatchObject({ collection: 'user_context', calls: 1 });

    // Prometheus metrics include the per-stage turn latency histograms.
    const metrics = await t.http.get('/metrics').expect(200);
    expect(metrics.text).toContain('vic_turn_stage_latency_ms_bucket{le="1000",stage="end_to_end",pipeline="CASCADE"}');
  });

  it('abandons a session in which the candidate never spoke', async () => {
    const u = await registerUser(t, 'silent');
    const { session } = await newSession(u.auth);
    const res = await t.http.post(`/sessions/${session.id}/end`).set(u.auth).expect(200);
    expect(res.body.status).toBe('ABANDONED');
  });

  it('abandons the session when the agent reports repeated failures', async () => {
    const u = await registerUser(t, 'failing');
    const { session } = await newSession(u.auth);
    await t.http
      .post('/internal/events')
      .set(agentAuth)
      .send({ events: [{ type: 'session_end', sessionId: session.id, reason: 'error', detail: '3 consecutive provider failures' }] })
      .expect(200);
    const res = await t.http.get(`/sessions/${session.id}`).set(u.auth).expect(200);
    expect(res.body.status).toBe('ABANDONED');
    expect(res.body.endReason).toMatch(/agent_error/);
  });

  it('closes a session ended for candidate conduct without scoring it', async () => {
    const u = await registerUser(t, 'abusive');
    const { session } = await newSession(u.auth);
    await t.http
      .post('/internal/events')
      .set(agentAuth)
      .send({ events: [{ type: 'session_end', sessionId: session.id, reason: 'conduct', detail: 'insult' }] })
      .expect(200);
    const res = await t.http.get(`/sessions/${session.id}`).set(u.auth).expect(200);
    expect(res.body.status).toBe('ABANDONED');
    expect(res.body.endReason).toBe('conduct');
    expect(res.body.scorecard ?? null).toBeNull();
  });

  it('keeps users out of each other\'s sessions', async () => {
    const a = await registerUser(t, 'a');
    const b = await registerUser(t, 'b');
    const { session } = await newSession(a.auth);
    await t.http.get(`/sessions/${session.id}`).set(b.auth).expect(404);
    await t.http.post(`/sessions/${session.id}/end`).set(b.auth).expect(404);
    const socket = io(`${t.baseUrl}/realtime`, { auth: { token: b.token }, transports: ['websocket'] });
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    expect(await socket.emitWithAck('join', { sessionId: session.id })).toEqual({ ok: false, error: 'not found' });
    socket.disconnect();
  });

  it('delete-my-data removes rows and vectors', async () => {
    const u = await registerUser(t, 'gdpr');
    await t.http.post('/documents').set(u.auth).field('kind', 'NOTES').field('text', 'Kafka streaming notes for deletion').expect(201);
    await waitFor(async () => {
      const docs = await t.http.get('/documents').set(u.auth);
      return docs.body[0]?.status === 'READY';
    });
    await newSession(u.auth);
    await t.http.delete('/users/me').set(u.auth).expect(204);
    await t.http.post('/auth/login').send({ email: u.email, password: 'correct horse battery' }).expect(401);
    const { QdrantService } = await import('../src/modules/vector/qdrant.service.js');
    const qdrant = t.app.get(QdrantService);
    expect(await qdrant.count('user_context', { must: [{ key: 'userId', match: { value: u.userId } }] })).toBe(0);
  });
});
