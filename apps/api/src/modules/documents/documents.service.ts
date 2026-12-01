import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Inject, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { Document as DocumentDto, UploadDocumentFields } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { FileStorageService } from '../../common/storage/file-storage.service.js';
import { looksLike, SUPPORTED_EXTENSIONS } from '../ingestion/parser.js';
import { jobIds, QUEUES, type IngestionJob } from '../queues/queues.js';
import { QdrantService } from '../vector/qdrant.service.js';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const toDto = (d: {
  id: string;
  kind: DocumentDto['kind'];
  filename: string;
  status: DocumentDto['status'];
  chunkCount: number;
  error: string | null;
  targetId: string | null;
  createdAt: Date;
}): DocumentDto => ({
  id: d.id,
  kind: d.kind,
  filename: d.filename,
  status: d.status,
  chunkCount: d.chunkCount,
  error: d.error,
  targetId: d.targetId,
  createdAt: d.createdAt.toISOString(),
});

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly qdrant: QdrantService,
    @InjectQueue(QUEUES.ingestion) private readonly queue: Queue<IngestionJob>,
  ) {}

  /** Stores the upload, creates a PENDING document and queues ingestion. Parsing happens in the worker. */
  async upload(userId: string, fields: UploadDocumentFields, file?: UploadedFile): Promise<DocumentDto> {
    if (fields.targetId) {
      const owned = await this.prisma.interviewTarget.findFirst({ where: { id: fields.targetId, userId }, select: { id: true } });
      if (!owned) throw new NotFoundException('Interview target not found');
    }

    let data: Buffer;
    let filename: string;
    let mimeType: string;
    if (file) {
      filename = basename(file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 200) || 'upload';
      const ext = extname(filename).toLowerCase();
      if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
        throw new BadRequestException(`Unsupported file type. Use ${SUPPORTED_EXTENSIONS.join(', ')}.`);
      }
      if (file.size > this.env.MAX_UPLOAD_MB * 1024 * 1024) throw new PayloadTooLargeException();
      if (!looksLike(file.buffer, filename)) throw new BadRequestException('File contents do not match its extension');
      data = file.buffer;
      mimeType = file.mimetype;
    } else if (fields.text?.trim()) {
      data = Buffer.from(fields.text, 'utf8');
      const title = fields.title?.trim().replace(/[^\w.\- ()]/g, '_').slice(0, 120);
      filename = `${title || fields.kind.toLowerCase().replace(/_/g, '-')}.txt`;
      mimeType = 'text/plain';
    } else {
      throw new BadRequestException('Provide a file or text');
    }

    const storageKey = this.storage.keyFor(userId, randomUUID(), extname(filename) || '.txt');
    await this.storage.put(storageKey, data);
    try {
      const doc = await this.prisma.document.create({
        data: {
          userId,
          targetId: fields.targetId,
          kind: fields.kind,
          filename,
          mimeType,
          sizeBytes: data.length,
          storageKey,
        },
      });
      await this.queue.add('ingest', { documentId: doc.id }, { jobId: jobIds.ingest(doc.id) });
      return toDto(doc);
    } catch (err) {
      await this.storage.delete(storageKey);
      throw err;
    }
  }

  async list(userId: string, targetId?: string): Promise<DocumentDto[]> {
    const rows = await this.prisma.document.findMany({
      where: { userId, ...(targetId ? { targetId } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toDto);
  }

  async reingest(userId: string, id: string): Promise<DocumentDto> {
    const doc = await this.prisma.document.findFirst({ where: { id, userId } });
    if (!doc) throw new NotFoundException('Document not found');
    const updated = await this.prisma.document.update({
      where: { id },
      data: { status: 'PENDING', error: null, contentHash: null },
    });
    await this.queue.add('ingest', { documentId: id }, { jobId: jobIds.ingest(id, Date.now()) });
    return toDto(updated);
  }

  async remove(userId: string, id: string): Promise<void> {
    const doc = await this.prisma.document.findFirst({ where: { id, userId } });
    if (!doc) throw new NotFoundException('Document not found');
    await this.qdrant.deleteByFilter('user_context', { must: [{ key: 'documentId', match: { value: id } }] });
    await this.storage.delete(doc.storageKey);
    await this.prisma.document.delete({ where: { id } });
  }
}
