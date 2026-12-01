'use client';

import '@livekit/components-styles';
import {
  BarVisualizer,
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  TrackToggle,
  useConnectionState,
  useVoiceAssistant,
} from '@livekit/components-react';
import type { RealtimeEvent, SessionDetail, TurnDto } from '@vic/contracts';
import { ConnectionState, Track } from 'livekit-client';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { STAGE_LEGEND } from '@/components/charts';
import { TranscriptTurn } from '@/components/transcript';
import { Badge, Button, Card, ErrorText, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { clock, TYPE_LABEL } from '@/lib/format';
import { useSessionEvents } from '@/lib/realtime';

interface Join {
  url: string;
  room: string;
  token: string;
}

export default function InterviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [join, setJoin] = useState<Join | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const detail = await api<SessionDetail>(`/sessions/${id}`);
        if (detail.status !== 'ACTIVE') {
          router.replace(`/sessions/${id}`);
          return;
        }
        setSession(detail);
        const stored = sessionStorage.getItem(`vic:lk:${id}`);
        setJoin(stored ? (JSON.parse(stored) as Join) : await api<Join>(`/sessions/${id}/join`, { method: 'POST' }));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [id, router]);

  return (
    <AppShell wide>
      <ErrorText>{error}</ErrorText>
      {!session || !join ? (
        !error && (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        )
      ) : (
        <LiveKitRoom serverUrl={join.url} token={join.token} connect audio video={false} className="contents">
          <Room session={session} />
          <RoomAudioRenderer />
        </LiveKitRoom>
      )}
    </AppShell>
  );
}

function Room({ session }: { session: SessionDetail }) {
  const router = useRouter();
  const { state, audioTrack, agent } = useVoiceAssistant();
  const connection = useConnectionState();
  const [turns, setTurns] = useState<TurnDto[]>(session.turns);
  const [caption, setCaption] = useState<string>('');
  const [ending, setEnding] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const onEvent = useCallback(
    (e: RealtimeEvent) => {
      if (e.type === 'turn') {
        setTurns((prev) => [...prev.filter((t) => t.index !== e.turn.index), e.turn].sort((a, b) => a.index - b.index));
        if (e.turn.speaker === 'USER') setCaption('');
      } else if (e.type === 'caption' && e.speaker === 'USER') {
        setCaption(e.final ? '' : e.text);
      } else if (e.type === 'session_status' && e.status !== 'ACTIVE') {
        router.replace(`/sessions/${session.id}`);
      }
    },
    [router, session.id],
  );
  useSessionEvents(session.id, onEvent);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, caption]);

  const elapsed = now - new Date(session.startedAt).getTime();
  const remaining = Math.max(0, session.timeLimitSec * 1000 - elapsed);

  async function end() {
    setEnding(true);
    sessionStorage.removeItem(`vic:lk:${session.id}`);
    await api(`/sessions/${session.id}/end`, { method: 'POST' }).catch(() => undefined);
    router.replace(`/sessions/${session.id}`);
  }

  const status = useMemo(() => {
    if (connection !== ConnectionState.Connected) return 'Connecting…';
    if (!agent) return 'Waiting for the interviewer to join…';
    return { listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', initializing: 'Getting ready', idle: 'Listening' }[state as string] ?? state;
  }, [connection, agent, state]);

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <div className="space-y-4">
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <Badge tone="info">{TYPE_LABEL[session.interviewType]}</Badge>
            <span className="tabular text-sm text-ink-2" aria-label="Time remaining">
              {clock(remaining)} left
            </span>
          </div>
          <h1 className="text-lg font-semibold">{session.role}</h1>
          {session.company && <p className="text-sm text-ink-2">{session.company}</p>}

          <div className="my-6 flex h-28 items-center justify-center rounded-xl bg-surface-2 [--lk-va-bar-width:18px] [--lk-va-bar-gap:8px] [--lk-fg:var(--accent)]">
            {audioTrack ? (
              <BarVisualizer state={state} trackRef={audioTrack} barCount={5} className="h-20 w-48" />
            ) : (
              <Spinner />
            )}
          </div>
          <p className="text-center text-sm font-medium" aria-live="polite">
            {status}
          </p>

          <div className="mt-6 flex items-center justify-center gap-3">
            <TrackToggle source={Track.Source.Microphone} className="rounded-lg border border-line bg-surface px-4 py-2 text-sm">
              Microphone
            </TrackToggle>
            <Button variant="danger" disabled={ending} onClick={() => void end()}>
              {ending ? 'Ending…' : 'End interview'}
            </Button>
          </div>
          <StartAudio label="Click to enable audio" className="mt-3 w-full rounded-lg bg-accent px-4 py-2 text-sm text-accent-ink" />
        </Card>
        <Card title="Tips">
          <ul className="list-disc space-y-1 pl-4 text-sm text-ink-2">
            <li>Speak naturally; you can interrupt the interviewer at any time.</li>
            <li>Think aloud. Pauses are fine, the interviewer waits for you to finish.</li>
            <li>Your scorecard is ready a few seconds after you end.</li>
          </ul>
        </Card>
      </div>

      <Card
        title="Live transcript"
        action={
          <span className="flex flex-wrap gap-3 text-xs text-ink-2">
            {STAGE_LEGEND.map((s) => (
              <span key={s.key} className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          </span>
        }
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
          {turns.length === 0 && !caption && <p className="text-sm text-ink-2">The transcript appears here as you talk.</p>}
          {turns.map((t) => (
            <TranscriptTurn key={t.index} turn={t} />
          ))}
          {caption && (
            <div className="text-sm text-ink-2 italic">
              <span className="font-medium not-italic">You</span> {caption}
            </div>
          )}
          <div ref={bottom} />
        </div>
      </Card>
    </div>
  );
}
