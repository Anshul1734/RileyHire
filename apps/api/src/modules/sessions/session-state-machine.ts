import type { SessionStatus } from '@vic/contracts';

export type SessionEvent = 'end_requested' | 'scoring_done' | 'scoring_failed' | 'abandon';

/**
 * ACTIVE --end_requested--> ENDING --scoring_done|scoring_failed--> COMPLETED
 * ACTIVE|ENDING --abandon--> ABANDONED
 * COMPLETED and ABANDONED are terminal.
 */
const TRANSITIONS: Record<SessionStatus, Partial<Record<SessionEvent, SessionStatus>>> = {
  ACTIVE: { end_requested: 'ENDING', abandon: 'ABANDONED' },
  ENDING: { scoring_done: 'COMPLETED', scoring_failed: 'COMPLETED', abandon: 'ABANDONED' },
  COMPLETED: {},
  ABANDONED: {},
};

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: SessionStatus,
    readonly event: SessionEvent,
  ) {
    super(`Cannot apply "${event}" to a session in status ${from}`);
  }
}

export function nextStatus(from: SessionStatus, event: SessionEvent): SessionStatus {
  const to = TRANSITIONS[from][event];
  if (!to) throw new InvalidTransitionError(from, event);
  return to;
}

export function canApply(from: SessionStatus, event: SessionEvent): boolean {
  return TRANSITIONS[from][event] !== undefined;
}

export function isTerminal(status: SessionStatus): boolean {
  return Object.keys(TRANSITIONS[status]).length === 0;
}

/** Statuses from which `event` is allowed; used as a `where` guard for optimistic concurrency. */
export function sourcesFor(event: SessionEvent): SessionStatus[] {
  return (Object.keys(TRANSITIONS) as SessionStatus[]).filter((s) => TRANSITIONS[s][event] !== undefined);
}
