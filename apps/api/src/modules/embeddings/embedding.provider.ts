/**
 * Embeddings sit behind one interface so retrieval quality can be compared
 * across models (local open model vs hosted APIs) without touching callers.
 */
export interface EmbeddingProvider {
  /** Stable id used in cache keys and recorded with each eval run. */
  readonly id: string;
  readonly dimensions: number;
  embed(texts: string[], purpose: 'document' | 'query'): Promise<number[][]>;
}

export function l2normalize(v: number[]): number[] {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return v.map((x) => x / norm);
}
