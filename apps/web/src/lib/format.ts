import { LATENCY_BUDGET_MS, type InterviewType, type PipelineKind, type RoleTrack, type SessionStatus } from '@vic/contracts';

export const TYPE_LABEL: Record<InterviewType, string> = {
  BEHAVIORAL: 'Behavioral',
  DSA_DISCUSSION: 'DSA discussion',
  PROJECT_DEEP_DIVE: 'Project deep-dive',
};

export const TRACK_LABEL: Record<RoleTrack, string> = {
  SOFTWARE: 'Software engineering',
  AI_ML: 'AI / ML',
  DATA: 'Data',
};

export const PIPELINE_LABEL: Record<PipelineKind, string> = {
  CASCADE: 'Cascade (STT → LLM → TTS)',
  SPEECH_TO_SPEECH: 'Speech-to-speech',
};

/** Short names for chart axes and legends. */
export const PIPELINE_SHORT: Record<PipelineKind, string> = {
  CASCADE: 'Cascade',
  SPEECH_TO_SPEECH: 'Speech-to-speech',
};

export const ms = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v)} ms`);

export const withinBudget = (v: number | null | undefined) => v != null && v <= LATENCY_BUDGET_MS;

export function date(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function clock(msSinceStart: number): string {
  const s = Math.floor(msSinceStart / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function score(v: number | null | undefined): string {
  return v == null ? '—' : Math.round(v).toString();
}

export const statusTone = (s: SessionStatus) =>
  s === 'COMPLETED' ? 'good' : s === 'ABANDONED' ? 'bad' : s === 'ENDING' ? 'info' : 'warn';

export const statusLabel = (s: SessionStatus) =>
  ({ ACTIVE: 'In progress', ENDING: 'Scoring', COMPLETED: 'Completed', ABANDONED: 'Ended early' })[s];

/** Wall-clock length of a session, e.g. "12m 40s". */
export function duration(startIso: string, endIso: string | null): string {
  if (!endIso) return '—';
  const s = Math.max(0, Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** A plain-language band for an overall score (derived from the number, never from the model). */
export function scoreBand(v: number | null | undefined): string {
  if (v == null) return '';
  return v >= 80 ? 'Strong' : v >= 65 ? 'Solid' : v >= 50 ? 'Developing' : 'Needs work';
}
