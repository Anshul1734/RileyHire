import { describe, expect, it } from 'vitest';
import { chunkDocument, groupItems, isHeading, normalizeText, splitLongItem, splitSections } from './chunker.js';

const RESUME = `Jane Doe
jane@example.com | github.com/jane

EXPERIENCE
Software Engineer Intern, Acme Cloud (May 2025 - Aug 2025)
• Built a rate limiter in Go that cut abusive traffic by 40%
• Migrated session storage from Postgres to Redis, p95 180ms -> 40ms

Research Assistant, Data Lab (Jan 2025 - Apr 2025)
- Trained a gradient-boosted model for churn prediction (AUC 0.87)

Projects
Voice Notes App
• React Native client with offline sync

SKILLS
Go, Python, TypeScript, PostgreSQL, Redis, Kubernetes`;

describe('normalizeText', () => {
  it('normalises newlines, zero-width characters and spacing', () => {
    expect(normalizeText('a\r\nb​  c\n\n\n\nd')).toBe('a\nb c\n\nd');
  });
});

describe('isHeading', () => {
  it('recognises common resume and JD headings', () => {
    for (const h of ['EXPERIENCE', 'Projects', 'Work Experience:', '## Skills', 'Requirements', 'SKILLS & TOOLS']) {
      expect(isHeading(h), h).toBe(true);
    }
  });

  it('rejects bullets and sentences', () => {
    for (const l of ['• Built a rate limiter', 'I built a rate limiter.', 'Software Engineer Intern, Acme Cloud (May 2025 - Aug 2025)']) {
      expect(isHeading(l), l).toBe(false);
    }
  });
});

describe('splitSections', () => {
  it('splits a resume by headings and keeps a header section', () => {
    const titles = splitSections(normalizeText(RESUME), 'RESUME').map((s) => s.title);
    expect(titles).toEqual(['Header', 'Experience', 'Projects', 'Skills']);
  });
});

describe('groupItems', () => {
  it('keeps each role together with its bullets', () => {
    const exp = splitSections(normalizeText(RESUME), 'RESUME').find((s) => s.title === 'Experience')!;
    const items = groupItems(exp.lines);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatch(/^Software Engineer Intern/);
    expect(items[0]).toContain('• Migrated session storage');
    expect(items[1]).toMatch(/^Research Assistant/);
  });
});

describe('chunkDocument', () => {
  it('never mixes sections and preserves section names', () => {
    const chunks = chunkDocument(RESUME, 'RESUME');
    expect(chunks.map((c) => c.section)).toEqual(['Header', 'Experience', 'Projects', 'Skills']);
    expect(chunks.every((c, i) => c.index === i)).toBe(true);
    expect(chunks.find((c) => c.section === 'Experience')!.text).toContain('Research Assistant');
  });

  it('packs items up to the word limit and splits the rest', () => {
    const chunks = chunkDocument(RESUME, 'RESUME', { maxWords: 25, overlapWords: 5 });
    const exp = chunks.filter((c) => c.section === 'Experience');
    expect(exp.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.split(/\s+/).length).toBeLessThanOrEqual(25 + 5);
  });

  it('is deterministic', () => {
    expect(chunkDocument(RESUME, 'RESUME')).toEqual(chunkDocument(RESUME, 'RESUME'));
  });

  it('returns nothing for empty input', () => {
    expect(chunkDocument('   \n  ', 'NOTES')).toEqual([]);
  });
});

describe('splitLongItem', () => {
  it('windows a long paragraph with overlap', () => {
    const sentence = (i: number) => `Sentence number ${i} talks about distributed systems and caching.`;
    const text = Array.from({ length: 30 }, (_, i) => sentence(i)).join(' ');
    const windows = splitLongItem(text, { maxWords: 40, overlapWords: 8 });
    expect(windows.length).toBeGreaterThan(3);
    // Overlap: the tail of each window starts the next one.
    const tail = windows[0].split(/\s+/).slice(-8).join(' ');
    expect(windows[1].startsWith(tail)).toBe(true);
  });

  it('falls back to word windows for a single giant sentence', () => {
    const giant = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ');
    const windows = splitLongItem(giant, { maxWords: 30, overlapWords: 5 });
    expect(windows[0].split(' ')).toHaveLength(30);
    expect(windows.at(-1)!.endsWith('w99')).toBe(true);
  });
});
