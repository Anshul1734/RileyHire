import { Global, Module } from '@nestjs/common';
import { EmbeddingsService } from './embeddings.service.js';

@Global()
@Module({
  providers: [EmbeddingsService],
  exports: [EmbeddingsService],
})
export class EmbeddingsModule {}
