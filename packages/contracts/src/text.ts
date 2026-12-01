/**
 * Filler-word detection shared by the scoring worker (stored on the scorecard)
 * and the web client (highlighted in the transcript).
 */

const SINGLE_FILLERS = ['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'like', 'basically', 'actually', 'literally'];
const MULTI_FILLERS = ['you know', 'i mean', 'kind of', 'sort of'];

/** "like" and the adverbs only count as fillers in filler positions; this keeps false positives down. */
const CONTEXT_SENSITIVE = new Set(['like', 'basically', 'actually', 'literally']);

export const FILLER_PATTERN = new RegExp(
  `\\b(${[...MULTI_FILLERS, ...SINGLE_FILLERS].map((w) => w.replace(' ', '\\s+')).join('|')})\\b`,
  'gi',
);

export function countFillerWords(text: string): number {
  let count = 0;
  const lower = text.toLowerCase();
  for (const match of lower.matchAll(FILLER_PATTERN)) {
    const word = match[1].replace(/\s+/g, ' ');
    if (CONTEXT_SENSITIVE.has(word)) {
      // Count "like"/"basically" only after a pause marker or at clause start: ", like," / "like, ".
      const before = lower.slice(Math.max(0, match.index - 2), match.index);
      const after = lower.slice(match.index + match[0].length, match.index + match[0].length + 1);
      const atClauseStart = match.index === 0 || /[,.;!?]\s?$/.test(before);
      if (!(atClauseStart || after === ',')) continue;
    }
    count += 1;
  }
  return count;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
