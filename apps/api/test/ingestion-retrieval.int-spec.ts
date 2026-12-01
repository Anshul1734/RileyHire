import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, startApp, waitFor, type TestApp } from './helpers.js';

let t: TestApp;
const resume = readFileSync(resolve(import.meta.dirname, '../../../data/samples/resume.md'));

beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

async function uploadResume(auth: Record<string, string>) {
  const res = await t.http
    .post('/documents')
    .set(auth)
    .field('kind', 'RESUME')
    .attach('file', resume, { filename: 'resume.md', contentType: 'text/markdown' })
    .expect(201);
  expect(res.body.status).toBe('PENDING');
  return res.body.id as string;
}

async function waitReady(auth: Record<string, string>, id: string) {
  return waitFor(async () => {
    const res = await t.http.get('/documents').set(auth).expect(200);
    const doc = res.body.find((d: { id: string }) => d.id === id);
    if (doc?.status === 'FAILED') throw new Error(`ingestion failed: ${doc.error}`);
    return doc?.status === 'READY' ? doc : undefined;
  });
}

describe('document ingestion and retrieval', () => {
  it('ingests a resume and a pasted job description into Qdrant', async () => {
    const u = await registerUser(t, 'ingest');
    const resumeId = await uploadResume(u.auth);
    const jd = await t.http
      .post('/documents')
      .set(u.auth)
      .field('kind', 'JOB_DESCRIPTION')
      .field('text', 'Requirements: Go, PostgreSQL, Kafka, observability with OpenTelemetry.')
      .expect(201);
    const ready = await waitReady(u.auth, resumeId);
    expect(ready.chunkCount).toBeGreaterThan(3);
    await waitReady(u.auth, jd.body.id);

    for (const mode of ['dense', 'hybrid', 'hybrid_rerank'] as const) {
      const res = await t.http
        .post('/retrieval/search')
        .set(u.auth)
        .send({ query: 'Kafka webhook consumer idempotent', collection: 'user_context', k: 3, mode, noTimeout: true })
        .expect(200);
      expect(res.body.mode).toBe(mode);
      expect(res.body.chunks.length).toBeGreaterThan(0);
      expect(res.body.chunks.length).toBeLessThanOrEqual(3);
    }
    const hybrid = await t.http
      .post('/retrieval/search')
      .set(u.auth)
      .send({ query: 'Kafka webhook consumer', collection: 'user_context', k: 3, mode: 'hybrid', noTimeout: true });
    expect(hybrid.body.chunks.map((c: { text: string }) => c.text).join(' ')).toMatch(/Kafka/);
  });

  it('never returns another user\'s chunks', async () => {
    const owner = await registerUser(t, 'owner');
    await waitReady(owner.auth, await uploadResume(owner.auth));
    const other = await registerUser(t, 'other');
    const res = await t.http
      .post('/retrieval/search')
      .set(other.auth)
      .send({ query: 'Kafka', collection: 'user_context', k: 5, noTimeout: true })
      .expect(200);
    expect(res.body.chunks).toEqual([]);
  });

  it('re-ingestion replaces points instead of duplicating them', async () => {
    const u = await registerUser(t, 'reingest');
    const id = await uploadResume(u.auth);
    const first = await waitReady(u.auth, id);
    await t.http.post(`/documents/${id}/reingest`).set(u.auth).expect(202);
    const second = await waitReady(u.auth, id);
    expect(second.chunkCount).toBe(first.chunkCount);
    const res = await t.http
      .post('/retrieval/search')
      .set(u.auth)
      .send({ query: 'Kafka webhook consumer', collection: 'user_context', k: 20, noTimeout: true });
    const ids: string[] = res.body.chunks.map((c: { id: string }) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeLessThanOrEqual(first.chunkCount);
  });

  it('rejects unsupported and mislabelled files', async () => {
    const u = await registerUser(t, 'reject');
    await t.http.post('/documents').set(u.auth).field('kind', 'RESUME').attach('file', Buffer.from('MZ\x90\x00'), 'resume.exe').expect(400);
    await t.http.post('/documents').set(u.auth).field('kind', 'RESUME').attach('file', Buffer.from('not a pdf'), 'resume.pdf').expect(400);
    await t.http.post('/documents').set(u.auth).field('kind', 'RESUME').expect(400);
  });

  it('deleting a document removes its vectors', async () => {
    const u = await registerUser(t, 'delete');
    const id = await uploadResume(u.auth);
    await waitReady(u.auth, id);
    await t.http.delete(`/documents/${id}`).set(u.auth).expect(204);
    const res = await t.http
      .post('/retrieval/search')
      .set(u.auth)
      .send({ query: 'Kafka', collection: 'user_context', k: 5, noTimeout: true });
    expect(res.body.chunks).toEqual([]);
  });
});
