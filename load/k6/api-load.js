// Load test: many concurrent interview sessions plus bursts of document ingestion.
//   k6 run -e API=http://localhost:4000 -e AGENT_TOKEN=$AGENT_SERVICE_TOKEN load/k6/api-load.js
// Watch the Grafana dashboard while it runs to find the first bottleneck
// (HTTP p95 by route, queue depth, Postgres/Redis latency in traces).
// Auth routes are rate limited per client IP: raise AUTH_RATE_LIMIT on the API for this test.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const API = __ENV.API || 'http://localhost:4000';
const AGENT = { headers: { Authorization: `Bearer ${__ENV.AGENT_TOKEN}`, 'Content-Type': 'application/json' } };
const eventsLatency = new Trend('agent_events_ms', true);

export const options = {
  scenarios: {
    sessions: { executor: 'ramping-vus', exec: 'session', startVUs: 1, stages: [
      { duration: '1m', target: 25 },
      { duration: '3m', target: 50 },
      { duration: '1m', target: 0 },
    ] },
    ingestion: { executor: 'constant-arrival-rate', exec: 'ingest', rate: 2, timeUnit: '1s', duration: '4m', preAllocatedVUs: 10, startTime: '30s' },
  },
  thresholds: {
    'http_req_failed{scenario:sessions}': ['rate<0.01'],
    'http_req_duration{name:internal_events}': ['p(95)<150'],
    'http_req_duration{name:internal_retrieve}': ['p(95)<350'],
    agent_events_ms: ['p(95)<150'],
  },
};

function json(body) {
  return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function user() {
  const email = `load-${__VU}-${__ITER}-${Date.now()}@example.com`;
  const res = http.post(`${API}/auth/register`, JSON.stringify({ email, password: 'load-test-password' }), json({}));
  check(res, { registered: (r) => r.status === 201 });
  return { headers: { Authorization: `Bearer ${res.json('accessToken')}`, 'Content-Type': 'application/json' } };
}

export function session() {
  const auth = user();
  const target = http.post(`${API}/targets`, JSON.stringify({ role: 'Backend Engineer', track: 'SOFTWARE', interviewType: 'BEHAVIORAL' }), auth).json();
  const created = http.post(`${API}/sessions`, JSON.stringify({ targetId: target.id, timeLimitMin: 5 }), auth);
  check(created, { 'session created': (r) => r.status === 201 });
  const sid = created.json('session.id');

  http.get(`${API}/internal/sessions/${sid}/context`, { ...AGENT, tags: { name: 'internal_context' } });
  // Simulate an interview: 6 exchanges of turn events and a retrieval per reply.
  let t = 0;
  for (let i = 0; i < 6; i++) {
    http.post(`${API}/internal/retrieve`, JSON.stringify({ sessionId: sid, turnIndex: i * 2 + 1, query: 'distributed systems project', collection: 'question_bank', k: 3 }), { ...AGENT, tags: { name: 'internal_retrieve' } });
    const events = [
      { type: 'turn', sessionId: sid, index: i * 2, speaker: 'USER', text: 'I built a rate limiter in Go with Redis.', startedAtMs: t, endedAtMs: t + 6000 },
      { type: 'turn', sessionId: sid, index: i * 2 + 1, speaker: 'INTERVIEWER', text: 'How did you test it?', startedAtMs: t + 6700, endedAtMs: t + 9000,
        metrics: { sttMs: 150, retrievalMs: 40, llmFirstTokenMs: 320, ttsFirstAudioMs: 130, endToEndMs: 700, bargeIn: false } },
    ];
    const res = http.post(`${API}/internal/events`, JSON.stringify({ events }), { ...AGENT, tags: { name: 'internal_events' } });
    eventsLatency.add(res.timings.duration);
    check(res, { 'events accepted': (r) => r.status === 200 });
    t += 10_000;
    sleep(1);
  }
  check(http.post(`${API}/sessions/${sid}/end`, null, auth), { ended: (r) => r.status === 200 });
}

export function ingest() {
  const auth = user();
  const text = 'Requirements: Go, Kafka, PostgreSQL, Redis, Kubernetes, observability. '.repeat(40);
  const res = http.post(`${API}/documents`, { kind: 'JOB_DESCRIPTION', text }, { headers: { Authorization: auth.headers.Authorization } });
  check(res, { 'document queued': (r) => r.status === 201 });
}
