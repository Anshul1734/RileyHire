import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { UploadDocumentFieldsSchema, type Document } from '@vic/contracts';
import { CurrentUser, type AuthUser } from '../../common/auth/auth-user.js';
import { DocumentsService, type UploadedFile as UploadedFileType } from './documents.service.js';

const IdSchema = z.string().min(1).max(64);
const ListQuerySchema = z.object({ targetId: z.string().max(64).optional() });
const MAX_BYTES = Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024;

@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  /** Upload a resume (file) or paste a job description (text). Returns the document in PENDING. */
  @Post()
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }))
  upload(
    @CurrentUser() user: AuthUser,
    @Body({ schema: UploadDocumentFieldsSchema }) body: z.output<typeof UploadDocumentFieldsSchema>,
    @UploadedFile() file?: UploadedFileType,
  ): Promise<Document> {
    return this.documents.upload(user.id, body, file);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: ListQuerySchema }) query: z.output<typeof ListQuerySchema>,
  ): Promise<Document[]> {
    return this.documents.list(user.id, query.targetId);
  }

  @Post(':id/reingest')
  @HttpCode(202)
  reingest(@CurrentUser() user: AuthUser, @Param('id', { schema: IdSchema }) id: string): Promise<Document> {
    return this.documents.reingest(user.id, id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', { schema: IdSchema }) id: string): Promise<void> {
    return this.documents.remove(user.id, id);
  }
}
