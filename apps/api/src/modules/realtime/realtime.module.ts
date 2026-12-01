import { Global, Module } from '@nestjs/common';
import { RealtimeService } from './realtime.service.js';

/** Publishing side, available to API and worker roles. The gateway is registered only in the API role. */
@Global()
@Module({ providers: [RealtimeService], exports: [RealtimeService] })
export class RealtimeModule {}
