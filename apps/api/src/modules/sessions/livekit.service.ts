import { Inject, Injectable, Logger } from '@nestjs/common';
import { AccessToken, RoomAgentDispatch, RoomConfiguration, RoomServiceClient } from 'livekit-server-sdk';
import type { DispatchMetadata } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

/** Mints join tokens and controls rooms. The agent is dispatched through the token's room configuration. */
@Injectable()
export class LiveKitService {
  private readonly logger = new Logger(LiveKitService.name);
  private readonly rooms: RoomServiceClient;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.rooms = new RoomServiceClient(env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  }

  get publicUrl(): string {
    return this.env.LIVEKIT_PUBLIC_URL;
  }

  /**
   * A token that lets one user join one room. When the first participant joins,
   * LiveKit dispatches the interviewer agent with the session metadata, so an
   * agent is only started for sessions a browser actually joins.
   */
  async joinToken(params: {
    room: string;
    identity: string;
    name: string;
    dispatch: DispatchMetadata;
    ttlSec: number;
  }): Promise<string> {
    const at = new AccessToken(this.env.LIVEKIT_API_KEY, this.env.LIVEKIT_API_SECRET, {
      identity: params.identity,
      name: params.name,
      ttl: params.ttlSec,
    });
    at.addGrant({
      roomJoin: true,
      room: params.room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    at.roomConfig = new RoomConfiguration({
      agents: [
        new RoomAgentDispatch({
          agentName: this.env.LIVEKIT_AGENT_NAME,
          metadata: JSON.stringify(params.dispatch),
        }),
      ],
    });
    return at.toJwt();
  }

  /** Closes the room, which disconnects the agent and ends its job. Best effort. */
  async closeRoom(room: string): Promise<void> {
    try {
      await this.rooms.deleteRoom(room);
    } catch (err) {
      this.logger.debug(`closeRoom(${room}) ignored: ${(err as Error).message}`);
    }
  }
}
