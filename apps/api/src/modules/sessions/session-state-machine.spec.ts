import { describe, expect, it } from 'vitest';
import { canApply, InvalidTransitionError, isTerminal, nextStatus, sourcesFor } from './session-state-machine.js';

describe('session state machine', () => {
  it('follows the happy path ACTIVE -> ENDING -> COMPLETED', () => {
    expect(nextStatus('ACTIVE', 'end_requested')).toBe('ENDING');
    expect(nextStatus('ENDING', 'scoring_done')).toBe('COMPLETED');
  });

  it('completes even when scoring fails, so sessions never get stuck', () => {
    expect(nextStatus('ENDING', 'scoring_failed')).toBe('COMPLETED');
  });

  it('allows abandoning from ACTIVE and ENDING only', () => {
    expect(nextStatus('ACTIVE', 'abandon')).toBe('ABANDONED');
    expect(nextStatus('ENDING', 'abandon')).toBe('ABANDONED');
    expect(canApply('COMPLETED', 'abandon')).toBe(false);
    expect(sourcesFor('abandon').sort()).toEqual(['ACTIVE', 'ENDING']);
  });

  it('rejects invalid transitions', () => {
    expect(() => nextStatus('COMPLETED', 'end_requested')).toThrow(InvalidTransitionError);
    expect(() => nextStatus('ACTIVE', 'scoring_done')).toThrow(/Cannot apply/);
    expect(() => nextStatus('ABANDONED', 'abandon')).toThrow();
  });

  it('marks COMPLETED and ABANDONED as terminal', () => {
    expect(isTerminal('COMPLETED')).toBe(true);
    expect(isTerminal('ABANDONED')).toBe(true);
    expect(isTerminal('ACTIVE')).toBe(false);
    expect(isTerminal('ENDING')).toBe(false);
  });

  it('only ACTIVE sessions can be ended', () => {
    expect(sourcesFor('end_requested')).toEqual(['ACTIVE']);
  });
});
