import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { InterviewType } from '@vic/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../common/prisma/prisma.service.js';
import { FileStorageService } from '../common/storage/file-storage.service.js';
import { jobIds, QUEUES } from '../modules/queues/queues.js';
import { computeOverall, RUBRIC_VERSION, RUBRICS } from '../modules/scoring/rubrics.js';
import { speechStats } from '../modules/scoring/speech-stats.js';

export const DEMO_EMAIL = 'demo@vic.dev';
export const DEMO_PASSWORD = 'demo-password-123';

/**
 * Development seed: a demo user, an interview target, the sample resume and job
 * description (queued for real ingestion), and four past sessions with
 * transcripts, per-turn timings and scorecards so the dashboard has something to
 * show. The past sessions are synthetic and labelled judgeModel "seed-demo";
 * they are never used for the measured results in the README.
 */
export async function seed(app: INestApplicationContext): Promise<void> {
  const prisma = app.get(PrismaService);
  const storage = app.get(FileStorageService);
  const queue = app.get<Queue>(getQueueToken(QUEUES.ingestion));
  const samples = resolve(process.env.SAMPLES_DIR ?? '../../data/samples');

  const existing = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (existing) {
    console.log(`demo user exists (${DEMO_EMAIL}); delete it first to reseed`);
    return;
  }

  const user = await prisma.user.create({
    data: { email: DEMO_EMAIL, passwordHash: await hash(DEMO_PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 }) },
  });
  const target = await prisma.interviewTarget.create({
    data: { userId: user.id, role: 'Backend Software Engineer', company: 'Acme Cloud', track: 'SOFTWARE', interviewType: 'BEHAVIORAL' },
  });
  await prisma.interviewTarget.create({
    data: { userId: user.id, role: 'Machine Learning Engineer', company: null, track: 'AI_ML', interviewType: 'PROJECT_DEEP_DIVE' },
  });

  for (const [file, kind] of [
    ['resume.md', 'RESUME'],
    ['job_description.md', 'JOB_DESCRIPTION'],
  ] as const) {
    const text = await readFile(resolve(samples, file), 'utf8');
    const storageKey = storage.keyFor(user.id, randomUUID(), '.md');
    await storage.put(storageKey, text);
    const doc = await prisma.document.create({
      data: {
        userId: user.id,
        // Resumes apply to every target; a job description belongs to one.
        targetId: kind === 'JOB_DESCRIPTION' ? target.id : null,
        kind,
        filename: file,
        mimeType: 'text/markdown',
        sizeBytes: Buffer.byteLength(text),
        storageKey,
      },
    });
    await queue.add('ingest', { documentId: doc.id }, { jobId: jobIds.ingest(doc.id) });
  }

  const plan: { daysAgo: number; type: InterviewType; quality: number }[] = [
    { daysAgo: 21, type: 'BEHAVIORAL', quality: 2 },
    { daysAgo: 14, type: 'BEHAVIORAL', quality: 3 },
    { daysAgo: 7, type: 'PROJECT_DEEP_DIVE', quality: 3 },
    { daysAgo: 2, type: 'BEHAVIORAL', quality: 4 },
  ];
  for (const [i, p] of plan.entries()) await seedSession(prisma, user.id, target.id, p, i);

  console.log(`seeded ${DEMO_EMAIL} / ${DEMO_PASSWORD}: 2 targets, 2 documents (ingestion queued), ${plan.length} sample sessions`);
}

const QA: Record<InterviewType, [string, string][]> = {
  BEHAVIORAL: [
    ['Tell me about a time you disagreed with a teammate on a technical decision.', 'In my internship we disagreed about caching session data in Postgres versus Redis. I wrote a short benchmark, um, showed Redis cut p95 from 180 to 40 milliseconds, and we agreed to use it with a fallback. I learned to bring data instead of opinions.'],
    ['Describe a project that failed or did not go as planned.', 'Our first recommendation service, uh, missed its launch date because I underestimated the data cleaning. I split the work into smaller milestones, shipped a rules-based version first, and next time I would prototype the data pipeline before committing to dates.'],
    ['Tell me about a time you had to learn something quickly.', 'I had two weeks to learn Kubernetes to deploy our API. I, like, followed the official tutorials, set up a staging cluster, and paired with an SRE. We deployed on time and I wrote the runbook the team still uses.'],
  ],
  DSA_DISCUSSION: [],
  PROJECT_DEEP_DIVE: [
    ['Walk me through the architecture of the project you are most proud of.', 'I built a document search service: a FastAPI backend, a Celery queue for ingestion, and pgvector for embeddings. I chose pgvector over a separate vector DB to keep operations simple at our scale, about two million chunks.'],
    ['What was the hardest bug you hit in that project?', 'Duplicate results after re-ingestion. Point ids were random, so retries duplicated chunks. I switched to deterministic ids from document id and chunk index, which made ingestion idempotent.'],
  ],
};

async function seedSession(
  prisma: PrismaService,
  userId: string,
  targetId: string,
  plan: { daysAgo: number; type: InterviewType; quality: number },
  n: number,
): Promise<void> {
  const startedAt = new Date(Date.now() - plan.daysAgo * 86_400_000);
  const qa = QA[plan.type];
  const turns: Prisma.TurnCreateWithoutSessionInput[] = [];
  let t = 0;
  const say = (speaker: 'USER' | 'INTERVIEWER', text: string, ms: number, metric?: Prisma.TurnMetricCreateWithoutTurnInput) => {
    turns.push({ index: turns.length, speaker, text, startedAtMs: t, endedAtMs: t + ms, metric: metric ? { create: metric } : undefined });
    t += ms + 400;
  };
  const latency = (k: number) => {
    // Plausible demo timings; real numbers come from the evaluation harness.
    const jitter = ((k * 37 + n * 11) % 9) * 25;
    const stt = 180 + jitter / 3;
    const llm = 320 + jitter;
    const tts = 150 + jitter / 2;
    return { sttMs: Math.round(stt), retrievalMs: k % 2 ? 60 : null, llmFirstTokenMs: Math.round(llm), ttsFirstAudioMs: Math.round(tts), endToEndMs: Math.round(stt + llm + tts + 40), bargeIn: k === 2 };
  };
  // The opening line answers nobody, so (like the real agent) it carries no stage timings.
  say('INTERVIEWER', `Hi, thanks for joining. Let's start with a few questions for the ${plan.type === 'BEHAVIORAL' ? 'behavioral' : 'project'} round.`, 4_000);
  qa.forEach(([q, a], k) => {
    say('INTERVIEWER', q, 5_000, latency(k + 1));
    say('USER', a, 25_000);
  });
  say('INTERVIEWER', 'That is all the time we have. Thanks, you will see your scorecard shortly.', 4_000, latency(9));

  const dims = RUBRICS[plan.type].map((d, k) => ({
    key: d.key,
    label: d.label,
    score: Math.max(1, Math.min(5, plan.quality + ((k + n) % 3 === 0 ? 1 : 0) - (k % 4 === 3 ? 1 : 0))),
    evidence: 'Sample evidence from the seeded transcript.',
    suggestion: `Practise ${d.label.toLowerCase()} with a concrete example.`,
  }));
  const speech = speechStats(turns.map((x) => ({ speaker: x.speaker, text: x.text, startedAtMs: x.startedAtMs, endedAtMs: x.endedAtMs ?? null })));
  const weakest = [...dims].sort((a, b) => a.score - b.score).slice(0, 2);
  await prisma.interviewSession.create({
    data: {
      userId,
      targetId,
      role: 'Backend Software Engineer',
      company: 'Acme Cloud',
      interviewType: plan.type,
      track: 'SOFTWARE',
      pipeline: 'CASCADE',
      status: 'COMPLETED',
      livekitRoom: `seed-${randomUUID()}`,
      timeLimitSec: 900,
      startedAt,
      endedAt: new Date(startedAt.getTime() + t),
      endReason: 'completed',
      turns: { create: turns },
      scorecard: {
        create: {
          overall: computeOverall(dims, plan.type),
          rubric: {
            version: RUBRIC_VERSION,
            dimensions: dims,
            summary: 'Seeded demo scorecard.',
            weakTopics: weakest.map((d) => d.label.toLowerCase()),
            questionFeedback: [],
            speech,
          } as unknown as Prisma.InputJsonValue,
          strengths: ['You gave concrete numbers when describing outcomes.'],
          improvements: [`Spend more time on ${weakest[0].label.toLowerCase()}.`],
          judgeModel: 'seed-demo',
          fillerWordCount: speech.fillerWordCount,
          wordsPerMinute: speech.wordsPerMinute,
        },
      },
    },
  });
}
