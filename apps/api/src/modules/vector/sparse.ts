/**
 * Sparse keyword vectors for hybrid search. Tokens are hashed into a 2^31 index
 * space with a sublinear term-frequency weight; Qdrant applies IDF server-side
 * (sparse vector `modifier: idf`), which together approximates BM25 scoring.
 */

const STOPWORDS = new Set(
  `a an and are as at be been but by can could did do does for from had has have how i if in into is it its
  me my of on or our so than that the their them then there these they this to was we were what when where
  which who why will with would you your about also just more most not only other some such very`
    .split(/\s+/)
    .filter(Boolean),
);

export interface SparseVector {
  indices: number[];
  values: number[];
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) ?? [])
    .map(stem)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/**
 * Very light suffix stripping so "scaling"/"scaled" and "cache"/"caches" share a
 * term, without mangling words like "redis", "analysis" or "status".
 */
export function stem(token: string): string {
  if (token.length <= 4 || /[\d+#.]/.test(token)) return token;
  for (const suffix of ['ing', 'ed']) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) return token.slice(0, -suffix.length);
  }
  if (/(sses|xes|ches|shes)$/.test(token)) return token.slice(0, -2);
  if (token.endsWith('s') && !/(ss|is|us|os|as)$/.test(token)) return token.slice(0, -1);
  return token;
}

/** FNV-1a 32-bit, masked to a non-negative int32 (Qdrant sparse indices are uint32). */
export function hashToken(token: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) & 0x7fffffff;
}

export function toSparseVector(text: string): SparseVector {
  const tf = new Map<number, number>();
  for (const token of tokenize(text)) {
    const idx = hashToken(token);
    tf.set(idx, (tf.get(idx) ?? 0) + 1);
  }
  const indices = [...tf.keys()].sort((a, b) => a - b);
  return { indices, values: indices.map((i) => 1 + Math.log(tf.get(i)!)) };
}
