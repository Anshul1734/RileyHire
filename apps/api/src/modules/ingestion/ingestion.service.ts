import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { FileStorageService } from '../../common/storage/file-storage.service.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import { pointIds } from '../vector/ids.js';
import { QdrantService } from '../vector/qdrant.service.js';
import { toSparseVector } from '../vector/sparse.js';
import { chunkDocument, embeddingText } from './chunker.js';
import { extractText } from './parser.js';

export type IngestOutcome = 'ingested' | 'unchanged' | 'missing';

/**
 * parse -> chunk -> embed -> upsert. Idempotent: point ids are derived from
 * (documentId, chunkIndex), stale points are removed first, and identical content
 * is skipped by hash, so a retried or duplicated job cannot create duplicates.
 */
@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly embeddings: EmbeddingsService,
    private readonly qdrant: QdrantService,
  ) {}

  async ingest(documentId: string): Promise<IngestOutcome> {
    const doc = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!doc) return 'missing'; // deleted before the job ran

    await this.prisma.document.update({ where: { id: doc.id }, data: { status: 'PROCESSING', error: null } });

    const data = await this.storage.get(doc.storageKey);
    const text = await extractText(data, doc.storageKey);
    const contentHash = createHash('sha256').update(text).digest('hex');

    if (doc.contentHash === contentHash && doc.chunkCount > 0) {
      await this.prisma.document.update({ where: { id: doc.id }, data: { status: 'READY' } });
      return 'unchanged';
    }

    const chunks = chunkDocument(text, doc.kind);
    if (chunks.length === 0) throw new Error('No readable text found in the document');

    const dense = await this.embeddings.embedDocuments(chunks.map(embeddingText));
    // Re-ingestion replaces: drop every point for this document, then upsert the new set.
    await this.qdrant.deleteByFilter('user_context', { must: [{ key: 'documentId', match: { value: doc.id } }] });
    await this.qdrant.upsert(
      'user_context',
      chunks.map((chunk, i) => ({
        id: pointIds.chunk(doc.id, chunk.index),
        dense: dense[i],
        sparse: toSparseVector(embeddingText(chunk)),
        payload: {
          userId: doc.userId,
          documentId: doc.id,
          // Job descriptions belong to one interview target; resumes and notes apply to all.
          targetId: doc.targetId ?? 'none',
          kind: doc.kind,
          section: chunk.section,
          chunkIndex: chunk.index,
          text: chunk.text,
        },
      })),
    );

    await this.prisma.document.update({
      where: { id: doc.id },
      data: { status: 'READY', chunkCount: chunks.length, contentHash, error: null },
    });
    this.logger.log({ documentId: doc.id, chunks: chunks.length }, 'document ingested');
    return 'ingested';
  }

  async markFailed(documentId: string, reason: string): Promise<void> {
    await this.prisma.document
      .update({ where: { id: documentId }, data: { status: 'FAILED', error: reason.slice(0, 500) } })
      .catch(() => undefined); // document may have been deleted meanwhile
  }
}
