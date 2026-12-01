import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import {
  DifficultySchema,
  InterviewTypeSchema,
  RoleTrackSchema,
  type InterviewQuestion,
  type InterviewType,
  type RoleTrack,
} from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys } from '../../common/redis/keys.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import { pointIds } from '../vector/ids.js';
import { QdrantService, type Filter } from '../vector/qdrant.service.js';
import { toSparseVector } from '../vector/sparse.js';

export const BankQuestionSchema = z.object({
  id: z.string().regex(/^[a-z]{2,4}-\d{3}$/),
  text: z.string().min(10),
  topic: z.string().min(2),
  difficulty: DifficultySchema,
  interviewTypes: z.array(InterviewTypeSchema).min(1),
  tracks: z.array(RoleTrackSchema).min(1),
  /** What a strong answer covers. Used by the judge, never sent to the interviewer. */
  rubric: z.array(z.string()).min(2),
  followUps: z.array(z.string()).min(1),
});
export type BankQuestion = z.infer<typeof BankQuestionSchema>;

export function parseQuestionBank(jsonl: string): BankQuestion[] {
  const questions: BankQuestion[] = [];
  const seen = new Set<string>();
  jsonl.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    const parsed = BankQuestionSchema.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`question bank line ${i + 1}: ${parsed.error.issues[0]?.message}`);
    if (seen.has(parsed.data.id)) throw new Error(`question bank line ${i + 1}: duplicate id ${parsed.data.id}`);
    seen.add(parsed.data.id);
    questions.push(parsed.data);
  });
  return questions;
}

export function toInterviewQuestion(q: BankQuestion): InterviewQuestion {
  return { id: q.id, text: q.text, topic: q.topic, difficulty: q.difficulty, followUps: q.followUps };
}

export function bankFilter(interviewType: InterviewType, track: RoleTrack, excludeIds: string[] = []): Filter {
  return {
    must: [
      { key: 'interviewTypes', match: { any: [interviewType] } },
      { key: 'tracks', match: { any: [track] } },
    ],
    must_not: excludeIds.length ? [{ key: 'questionId', match: { any: excludeIds } }] : undefined,
  };
}

/** Loads the curated question bank (data/question_bank/questions.jsonl) and keeps Qdrant in sync with it. */
@Injectable()
export class QuestionBankService {
  private readonly logger = new Logger(QuestionBankService.name);
  private questions = new Map<string, BankQuestion>();
  private loaded: Promise<void> | null = null;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly qdrant: QdrantService,
    private readonly embeddings: EmbeddingsService,
  ) {}

  private async readFile(): Promise<{ raw: string; questions: BankQuestion[] }> {
    const raw = await readFile(resolve(this.env.QUESTION_BANK_PATH), 'utf8');
    return { raw, questions: parseQuestionBank(raw) };
  }

  ensureLoaded(): Promise<void> {
    this.loaded ??= this.readFile()
      .then(({ questions }) => {
        this.questions = new Map(questions.map((q) => [q.id, q]));
      })
      .catch((err) => {
        this.loaded = null;
        throw err;
      });
    return this.loaded;
  }

  async get(id: string): Promise<BankQuestion | undefined> {
    await this.ensureLoaded();
    return this.questions.get(id);
  }

  async all(): Promise<BankQuestion[]> {
    await this.ensureLoaded();
    return [...this.questions.values()];
  }

  /**
   * Upserts the bank into Qdrant when the file changed (tracked by content hash
   * in Redis) and removes questions that were deleted from the file.
   */
  async sync(force = false): Promise<{ upserted: number; removed: number; skipped: boolean }> {
    const { raw, questions } = await this.readFile();
    this.questions = new Map(questions.map((q) => [q.id, q]));
    this.loaded = Promise.resolve();
    const version = `${this.embeddings.provider.id}:${createHash('sha256').update(raw).digest('hex')}`;
    await this.qdrant.ensureCollections();
    const current = await this.redis.get(keys.questionBankVersion());
    const count = await this.qdrant.count('question_bank');
    if (!force && current === version && count === questions.length) {
      return { upserted: 0, removed: 0, skipped: true };
    }

    const texts = questions.map((q) => `${q.topic}: ${q.text}`);
    const dense = await this.embeddings.embedDocuments(texts);
    await this.qdrant.upsert(
      'question_bank',
      questions.map((q, i) => ({
        id: pointIds.question(q.id),
        dense: dense[i],
        sparse: toSparseVector(texts[i]),
        payload: {
          questionId: q.id,
          text: q.text,
          topic: q.topic,
          difficulty: q.difficulty,
          interviewTypes: q.interviewTypes,
          tracks: q.tracks,
          followUps: q.followUps,
        },
      })),
    );

    const wanted = new Set(questions.map((q) => pointIds.question(q.id)));
    const existing = await this.qdrant.scroll('question_bank', {}, 10_000);
    const stale = existing.map((p) => p.id).filter((id) => !wanted.has(id));
    await this.qdrant.deleteIds('question_bank', stale);

    await this.redis.set(keys.questionBankVersion(), version);
    this.logger.log(`question bank synced: ${questions.length} questions, ${stale.length} removed`);
    return { upserted: questions.length, removed: stale.length, skipped: false };
  }
}
