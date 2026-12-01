'use client';

import type { RealtimeEvent } from '@vic/contracts';
import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api';

let configPromise: Promise<{ realtimeUrl: string }> | null = null;
const runtimeConfig = () => (configPromise ??= fetch('/runtime-config').then((r) => r.json()));

/**
 * Subscribes to live events for one session (captions, stored turns with
 * timings, agent state, status changes). Authenticates with the in-memory
 * access token and re-authenticates on reconnect.
 */
export function useSessionEvents(sessionId: string | null, onEvent: (e: RealtimeEvent) => void): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!sessionId) return;
    let socket: Socket | null = null;
    let cancelled = false;
    void (async () => {
      const { realtimeUrl } = await runtimeConfig();
      if (cancelled) return;
      socket = io(`${realtimeUrl}/realtime`, {
        transports: ['websocket'],
        auth: (cb) => cb({ token: getAccessToken() }),
        reconnectionDelayMax: 5_000,
      });
      socket.on('connect', () => void socket?.emit('join', { sessionId }));
      socket.on('event', (e: RealtimeEvent) => handler.current(e));
      socket.on('error', async () => {
        await refreshSession();
        socket?.connect();
      });
    })();
    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, [sessionId]);
}
