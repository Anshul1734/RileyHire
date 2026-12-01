import 'reflect-metadata';
import 'dotenv/config';
import { getQueueToken } from '@nestjs/bullmq';
import { NestFactory } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { CoreModule } from '../core.module.js';
import { PrismaService } from '../common/prisma/prisma.service.js';
import { QuestionBankService } from '../modules/question-bank/question-bank.service.js';
import { jobIds, QUEUES } from '../modules/queues/queues.js';
import { QdrantService } from '../modules/vector/qdrant.service.js';
import { seed } from './seed.js';

const USAGE = `usage: node dist/cli/main.js <command> [--force]

commands:
  sync-question-bank   load data/question_bank/questions.jsonl into Qdrant (skips if unchanged)
  reindex              recreate Qdrant collections, reload the bank, re-ingest every document
  seed                 create a demo user with documents and sample sessions (development only)`;

async function main(): Promise<void> {
  const [command, ...flags] = process.argv.slice(2);
  const force = flags.includes('--force');
  if (!command || command === '--help') {
    console.log(USAGE);
    return;
  }
  const app = await NestFactory.createApplicationContext(CoreModule, { logger: ['error', 'warn', 'log'] });
  try {
    const bank = app.get(QuestionBankService);
    const qdrant = app.get(QdrantService);
    switch (command) {
      case 'sync-question-bank': {
        console.log(await bank.sync(force));
        break;
      }
      case 'reindex': {
        const prisma = app.get(PrismaService);
        const queue = app.get<Queue>(getQueueToken(QUEUES.ingestion));
        await qdrant.recreateAll();
        console.log('question bank:', await bank.sync(true));
        const docs = await prisma.document.findMany({ select: { id: true } });
        await prisma.document.updateMany({ data: { status: 'PENDING', contentHash: null, chunkCount: 0 } });
        for (const d of docs) await queue.add('ingest', { documentId: d.id }, { jobId: jobIds.ingest(d.id, Date.now()) });
        console.log(`queued ${docs.length} documents for re-ingestion (a worker must be running)`);
        break;
      }
      case 'seed': {
        if (process.env.NODE_ENV === 'production' && !force) throw new Error('Refusing to seed in production without --force');
        await seed(app);
        break;
      }
      default:
        console.error(`unknown command: ${command}\n\n${USAGE}`);
        process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
