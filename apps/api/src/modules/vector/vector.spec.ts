import { describe, expect, it } from 'vitest';
import { completeRanking } from '../llm/anthropic.backend.js';
import { HeuristicBackend } from '../llm/heuristic.backend.js';
import { HashEmbeddingProvider } from '../embeddings/providers.js';
import { pointIds, uuidv5 } from './ids.js';
import { hashToken, toSparseVector, tokenize } from './sparse.js';

describe('sparse vectors', () => {
  it('tokenizes, drops stopwords and lightly stems', () => {
    expect(tokenize('The scaling of Redis caches and C++ / C# services')).toEqual(['scal', 'redis', 'cach', 'c++', 'c#', 'service']);
  });

  it('produces sorted unique indices with sublinear tf weights', () => {
    const v = toSparseVector('redis redis redis kafka');
    expect(v.indices).toEqual([...v.indices].sort((a, b) => a - b));
    expect(new Set(v.indices).size).toBe(v.indices.length);
    const redis = v.values[v.indices.indexOf(hashToken('redis'))];
    const kafka = v.values[v.indices.indexOf(hashToken('kafka'))];
    expect(redis).toBeCloseTo(1 + Math.log(3));
    expect(kafka).toBe(1);
  });

  it('hashes into non-negative int32 space', () => {
    for (const t of ['a', 'kubernetes', 'ß', '🙂']) {
      const h = hashToken(t);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(0x7fffffff);
    }
  });
});

describe('deterministic point ids', () => {
  it('produces valid, stable v5 UUIDs', () => {
    const id = pointIds.chunk('doc_1', 3);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(pointIds.chunk('doc_1', 3)).toBe(id);
    expect(pointIds.chunk('doc_1', 4)).not.toBe(id);
  });

  it('matches the RFC 4122 test vector', () => {
    // uuid5(NAMESPACE_DNS, "python.org") from the Python standard library docs.
    expect(uuidv5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });
});

describe('completeRanking', () => {
  it('drops invalid and duplicate indices and appends missing ones', () => {
    expect(completeRanking([2, 2, 9, -1, 0], 4)).toEqual([2, 0, 1, 3]);
  });
});

describe('fallback backends', () => {
  it('hash embeddings are deterministic and unit length', async () => {
    const p = new HashEmbeddingProvider(64);
    const [a] = await p.embed(['redis caching layer']);
    const [b] = await p.embed(['redis caching layer']);
    expect(a).toEqual(b);
    expect(Math.hypot(...a)).toBeCloseTo(1);
  });

  it('heuristic judge scores every rubric dimension', async () => {
    const res = await new HeuristicBackend().judge({
      interviewType: 'DSA_DISCUSSION',
      role: 'SWE',
      company: null,
      transcript: [
        { speaker: 'INTERVIEWER', text: 'How would you find duplicates in an array?' },
        { speaker: 'USER', text: 'Can I assume the input fits in memory? I would use a hash set, which is O(n) time and O(n) space, instead of sorting which is n log n. Edge case: an empty array returns nothing.' },
      ],
    });
    expect(res.output.dimensions.map((d) => d.key)).toEqual(['problem_understanding', 'approach', 'complexity', 'correctness', 'communication']);
    expect(res.output.dimensions.every((d) => d.score >= 1 && d.score <= 5)).toBe(true);
  });

  it('heuristic rerank orders by term overlap', async () => {
    const order = await new HeuristicBackend().rerank('redis cache latency', ['kafka streams', 'redis cache for latency', 'cache warmup']);
    expect(order[0]).toBe(1);
  });
});
