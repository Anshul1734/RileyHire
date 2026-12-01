import type { DocumentKind } from '@vic/contracts';

export interface Chunk {
  index: number;
  section: string;
  text: string;
}

export interface ChunkOptions {
  /** Upper bound per chunk; ~120 words keeps a chunk to roughly 160 tokens. */
  maxWords: number;
  /** Words repeated between consecutive windows when one item must be split. */
  overlapWords: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { maxWords: 120, overlapWords: 20 };

const KNOWN_HEADINGS = [
  'summary', 'profile', 'objective', 'about', 'about me', 'professional summary',
  'experience', 'work experience', 'professional experience', 'employment', 'employment history', 'internships', 'internship',
  'education', 'academic background', 'projects', 'personal projects', 'academic projects', 'selected projects',
  'skills', 'technical skills', 'core skills', 'technologies', 'tools',
  'publications', 'research', 'certifications', 'certificates', 'awards', 'achievements', 'honors',
  'leadership', 'activities', 'extracurricular', 'volunteering', 'positions of responsibility', 'coursework', 'relevant coursework',
  'responsibilities', 'what you will do', "what you'll do", 'requirements', 'qualifications', 'minimum qualifications',
  'preferred qualifications', 'nice to have', 'about the role', 'about the team', 'about us', 'benefits', 'who you are',
];

const BULLET = /^(?:[•◦▪●■‣∙·*\-–—]|\d{1,2}[.)])\s+/;

export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‍﻿]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\t/g, ' ')
    .split('\n')
    .map((l) => l.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isHeading(line: string): boolean {
  if (!line || line.length > 60 || BULLET.test(line)) return false;
  if (/^#{1,6}\s+\S/.test(line)) return true;
  const bare = line.replace(/:$/, '').trim().toLowerCase();
  if (KNOWN_HEADINGS.includes(bare)) return true;
  const letters = line.replace(/[^A-Za-z]/g, '');
  const words = line.split(/\s+/).length;
  // ALL-CAPS short lines ("WORK EXPERIENCE", "SKILLS & TOOLS") are headings in most resumes.
  return letters.length >= 3 && letters === letters.toUpperCase() && words <= 5 && !/[.,;]$/.test(line);
}

function headingTitle(line: string): string {
  const t = line.replace(/^#{1,6}\s+/, '').replace(/:$/, '').trim();
  return t
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w.length > 2 || w === 'me' ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

interface Section {
  title: string;
  lines: string[];
}

export function splitSections(text: string, kind: DocumentKind): Section[] {
  const defaultTitle = kind === 'JOB_DESCRIPTION' ? 'Overview' : kind === 'RESUME' ? 'Header' : 'Notes';
  const sections: Section[] = [{ title: defaultTitle, lines: [] }];
  for (const line of text.split('\n')) {
    if (isHeading(line)) sections.push({ title: headingTitle(line), lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }
  return sections.filter((s) => s.lines.some((l) => l.length > 0));
}

/**
 * Groups a section's lines into items: a non-bullet line (a role, a project
 * title) plus the bullets beneath it, or a prose paragraph. Items are the unit
 * we try not to split, because a bullet means little without its heading.
 */
export function groupItems(lines: string[]): string[] {
  const items: string[][] = [];
  let current: string[] = [];
  let lastWasBullet = false;
  const flush = () => {
    if (current.length) items.push(current);
    current = [];
  };
  for (const line of lines) {
    if (!line) {
      flush();
      lastWasBullet = false;
      continue;
    }
    const bullet = BULLET.test(line);
    if (!bullet && lastWasBullet) flush();
    current.push(bullet ? `• ${line.replace(BULLET, '')}` : line);
    lastWasBullet = bullet;
  }
  flush();
  return items.map((i) => i.join('\n'));
}

const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Splits an oversized item into overlapping word windows, cutting at sentence or bullet boundaries when possible. */
export function splitLongItem(item: string, opts: ChunkOptions): string[] {
  const units = item
    .split(/(?<=[.!?])\s+|\n/)
    .map((u) => u.trim())
    .filter(Boolean);
  const windows: string[] = [];
  let current: string[] = [];
  let words = 0;
  for (const unit of units) {
    const n = wordCount(unit);
    if (n > opts.maxWords) {
      // A single giant sentence: fall back to fixed word windows.
      if (current.length) windows.push(current.join(' '));
      current = [];
      words = 0;
      const tokens = unit.split(/\s+/);
      const step = Math.max(1, opts.maxWords - opts.overlapWords);
      for (let i = 0; i < tokens.length; i += step) {
        windows.push(tokens.slice(i, i + opts.maxWords).join(' '));
        if (i + opts.maxWords >= tokens.length) break;
      }
      continue;
    }
    if (words + n > opts.maxWords && current.length) {
      windows.push(current.join(' '));
      // Carry the tail of the previous window forward as overlap.
      const tail = current.join(' ').split(/\s+/).slice(-opts.overlapWords).join(' ');
      current = opts.overlapWords > 0 ? [tail] : [];
      words = wordCount(tail);
    }
    current.push(unit);
    words += n;
  }
  if (current.length) windows.push(current.join(' '));
  return windows;
}

/** Structure first (sections, then items), size second (pack items up to maxWords, split oversized ones with overlap). */
export function chunkDocument(raw: string, kind: DocumentKind, opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS): Chunk[] {
  const text = normalizeText(raw);
  if (!text) return [];
  const chunks: Chunk[] = [];
  for (const section of splitSections(text, kind)) {
    let buffer: string[] = [];
    let words = 0;
    const flush = () => {
      if (buffer.length) chunks.push({ index: chunks.length, section: section.title, text: buffer.join('\n') });
      buffer = [];
      words = 0;
    };
    for (const item of groupItems(section.lines)) {
      const n = wordCount(item);
      if (n > opts.maxWords) {
        flush();
        for (const window of splitLongItem(item, opts)) {
          chunks.push({ index: chunks.length, section: section.title, text: window });
        }
        continue;
      }
      if (words + n > opts.maxWords) flush();
      buffer.push(item);
      words += n;
    }
    flush();
  }
  return chunks;
}

/** Text that gets embedded: the section name gives short bullets their context. */
export function embeddingText(chunk: Chunk): string {
  return `${chunk.section}: ${chunk.text}`;
}
