'use client';

import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useConnectionState,
  useLocalParticipant,
  useTrackVolume,
  useVoiceAssistant,
} from '@livekit/components-react';
import type { RealtimeEvent, SessionDetail, TurnDto } from '@vic/contracts';
import { ConnectionState, type LocalAudioTrack } from 'livekit-client';
import { Headphones, Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { RileyOrb, type OrbState } from '@/components/riley-orb';
import { TranscriptTurn } from '@/components/transcript';
import { Alert, Badge, Button, cx, LinkButton, LogoMark, Spinner, type Tone } from '@/components/ui';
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
    <AppShell focus>
      {error ? (
        <div className="mx-auto max-w-md px-4 py-24">
          <Alert tone="bad" title="Could not open the interview">
            {error}
          </Alert>
          <LinkButton href="/targets" variant="secondary" className="mt-4">
            Back to practice
          </LinkButton>
        </div>
      ) : !session || !join ? (
        <div className="flex h-dvh flex-col items-center justify-center gap-3 text-sm text-ink-2">
          <Spinner />
          Preparing your interview room…
        </div>
      ) : (
        <LiveKitRoom serverUrl={join.url} token={join.token} connect audio video={false} className="contents">
          <Room session={session} />
          <RoomAudioRenderer />
        </LiveKitRoom>
      )}
    </AppShell>
  );
}

const STATE_TEXT: Record<OrbState, string> = {
  connecting: 'Connecting…',
  initializing: 'Riley is getting ready…',
  listening: 'Riley is listening',
  thinking: 'Riley is thinking',
  speaking: 'Riley is speaking',
  idle: 'Riley is listening',
};

function Room({ session }: { session: SessionDetail }) {
  const router = useRouter();
  const { state, audioTrack, agent } = useVoiceAssistant();
  const connection = useConnectionState();
  const { localParticipant, microphoneTrack, isMicrophoneEnabled } = useLocalParticipant();
  const rileyVolume = useTrackVolume(audioTrack);
  const micVolume = useTrackVolume(microphoneTrack?.track as LocalAudioTrack | undefined);

  const [turns, setTurns] = useState<TurnDto[]>(session.turns);
  const [caption, setCaption] = useState('');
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

  const limitMs = session.timeLimitSec * 1000;
  const elapsed = now - new Date(session.startedAt).getTime();
  const remaining = Math.max(0, limitMs - elapsed);
  const progress = Math.min(1, elapsed / limitMs);

  const orbState: OrbState = useMemo(() => {
    if (connection !== ConnectionState.Connected || !agent) return 'connecting';
    const s = state as string;
    return s === 'speaking' || s === 'thinking' || s === 'listening' || s === 'initializing' ? s : 'idle';
  }, [connection, agent, state]);

  const conn: { tone: Tone; label: string } =
    connection === ConnectionState.Connected
      ? { tone: 'good', label: 'Connected' }
      : connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting
        ? { tone: 'warn', label: 'Reconnecting' }
        : connection === ConnectionState.Disconnected
          ? { tone: 'bad', label: 'Disconnected' }
          : { tone: 'warn', label: 'Connecting' };

  async function end() {
    setEnding(true);
    sessionStorage.removeItem(`vic:lk:${session.id}`);
    await api(`/sessions/${session.id}/end`, { method: 'POST' }).catch(() => undefined);
    router.replace(`/sessions/${session.id}`);
  }

  const lastRiley = [...turns].reverse().find((t) => t.speaker === 'INTERVIEWER');

  return (
    <div className="flex h-dvh flex-col bg-page">
      {/* Top bar */}
      <header className="relative flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 sm:px-6">
        <Link href="/dashboard" aria-label="RileyHire dashboard">
          <LogoMark size={28} />
        </Link>
        <div className="min-w-0 border-l border-line pl-3">
          <p className="truncate text-sm font-semibold text-ink">
            {session.role}
            {session.company && <span className="font-normal text-ink-3"> at {session.company}</span>}
          </p>
          <p className="text-xs text-ink-3">{TYPE_LABEL[session.interviewType]} interview</p>
        </div>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <span className="hidden sm:inline-flex">
            <Badge tone={conn.tone}>{conn.label}</Badge>
          </span>
          <span
            className={cx(
              'tabular rounded-lg px-2.5 py-1 text-sm font-medium',
              remaining < 60_000 ? 'bg-warn-soft text-warn' : 'bg-surface-2 text-ink',
            )}
            aria-label="Time remaining"
          >
            {clock(remaining)}
          </span>
          <Button variant="danger" size="sm" icon={PhoneOff} loading={ending} onClick={() => void end()}>
            <span className="hidden sm:inline">End interview</span>
            <span className="sm:hidden">End</span>
          </Button>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-transparent" aria-hidden>
          <div className="h-full bg-accent transition-[width] duration-1000 ease-linear" style={{ width: `${progress * 100}%` }} />
        </div>
      </header>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[1fr_420px]">
        {/* Stage */}
        <section className="relative flex min-h-0 flex-col items-center justify-center overflow-hidden px-6 py-8">
          <div className="bg-grid pointer-events-none absolute inset-0 opacity-50 [mask-image:radial-gradient(circle_at_center,black,transparent_60%)]" />
          <div className="relative flex flex-col items-center">
            <RileyOrb state={orbState} volume={rileyVolume} />
            <p className="mt-2 text-base font-medium text-ink" aria-live="polite">
              {STATE_TEXT[orbState]}
            </p>
            <p className="mt-1 h-5 text-sm text-ink-3">
              {orbState === 'listening' || orbState === 'idle' ? 'Take your time. Pauses are fine.' : ''}
            </p>

            <div className="mt-6 min-h-[72px] w-full max-w-xl text-center">
              {caption ? (
                <p className="text-lg leading-relaxed text-ink">
                  {caption}
                  <span className="typing-dot ml-1 text-ink-3">●</span>
                </p>
              ) : lastRiley ? (
                <p className="line-clamp-3 text-lg leading-relaxed text-ink-2">“{lastRiley.text}”</p>
              ) : (
                <p className="text-sm text-ink-3">Riley will greet you in a moment.</p>
              )}
            </div>
          </div>

          {/* Controls */}
          <div className="relative mt-8 flex items-center gap-4">
            <button
              type="button"
              onClick={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
              aria-pressed={isMicrophoneEnabled}
              aria-label={isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
              className={cx(
                'relative grid h-14 w-14 place-items-center rounded-full border shadow-sm transition',
                isMicrophoneEnabled ? 'border-line bg-surface text-ink hover:bg-surface-2' : 'border-transparent bg-critical-soft text-critical-text',
              )}
            >
              {isMicrophoneEnabled && (
                <span
                  aria-hidden
                  className="absolute inset-0 rounded-full ring-2 ring-accent transition-opacity"
                  style={{ opacity: Math.min(1, micVolume * 4) }}
                />
              )}
              {isMicrophoneEnabled ? <Mic className="h-5 w-5" aria-hidden /> : <MicOff className="h-5 w-5" aria-hidden />}
            </button>
            <button
              type="button"
              onClick={() => void end()}
              disabled={ending}
              aria-label="End interview"
              className="grid h-14 w-14 place-items-center rounded-full bg-critical text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
            >
              <PhoneOff className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <p className="relative mt-4 flex items-center gap-1.5 text-xs text-ink-3">
            <Headphones className="h-3.5 w-3.5" aria-hidden /> Headphones recommended · you can interrupt Riley at any time
          </p>

          <StartAudio
            label="Enable audio"
            className="absolute bottom-6 left-1/2 inline-flex h-10 -translate-x-1/2 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-ink shadow-lg"
          />
        </section>

        {/* Transcript */}
        <aside className="flex min-h-0 flex-col border-t border-line bg-surface lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="text-sm font-semibold text-ink">Live transcript</h2>
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-3">
              <Volume2 className="h-3.5 w-3.5" aria-hidden /> {turns.length} turns
            </span>
          </div>
          <div className="max-h-[40vh] min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 lg:max-h-none">
            {turns.length === 0 && !caption && <p className="text-sm text-ink-3">The conversation appears here as you talk.</p>}
            {turns.map((t) => (
              <TranscriptTurn key={t.index} turn={t} live />
            ))}
            {caption && (
              <div className="flex gap-3 opacity-70">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-3 text-[11px] font-semibold text-ink-2">
                  You
                </span>
                <p className="pt-1 text-sm italic text-ink-2">{caption}</p>
              </div>
            )}
            <div ref={bottom} />
          </div>
        </aside>
      </div>
    </div>
  );
}
