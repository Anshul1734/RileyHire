import { countFillerWords, countWords } from '@vic/contracts';

export interface SpeechStats {
  userWords: number;
  fillerWordCount: number;
  /** Seconds the candidate spent speaking, from turn timestamps. */
  speakingSec: number | null;
  wordsPerMinute: number | null;
  fillerWordsPerMin: number | null;
}

/** Speaking pace and filler words from the candidate's turns. */
export function speechStats(turns: { speaker: string; text: string; startedAtMs: number; endedAtMs: number | null }[]): SpeechStats {
  const user = turns.filter((t) => t.speaker === 'USER');
  const userWords = user.reduce((n, t) => n + countWords(t.text), 0);
  const fillerWordCount = user.reduce((n, t) => n + countFillerWords(t.text), 0);
  const timed = user.filter((t) => t.endedAtMs !== null && t.endedAtMs > t.startedAtMs);
  const speakingMs = timed.reduce((ms, t) => ms + (t.endedAtMs! - t.startedAtMs), 0);
  const speakingSec = timed.length ? speakingMs / 1000 : null;
  const timedWords = timed.reduce((n, t) => n + countWords(t.text), 0);
  const minutes = speakingSec ? speakingSec / 60 : null;
  return {
    userWords,
    fillerWordCount,
    speakingSec: speakingSec === null ? null : Math.round(speakingSec),
    wordsPerMinute: minutes && minutes > 0.05 ? Math.round(timedWords / minutes) : null,
    fillerWordsPerMin: minutes && minutes > 0.05 ? Math.round((fillerWordCount / minutes) * 10) / 10 : null,
  };
}
