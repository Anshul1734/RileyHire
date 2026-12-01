import { describe, expect, it } from 'vitest';
import { decodeVector, encodeVector } from './embeddings.service.js';

describe('embedding cache codec', () => {
  it('round-trips a vector even when the Buffer sits at an unaligned offset', () => {
    const vector = [0.25, -1.5, 3];
    const encoded = encodeVector(vector);
    // Simulate ioredis handing back a slice of a shared pool at an odd byte offset.
    const pool = Buffer.alloc(encoded.byteLength + 3);
    encoded.copy(pool, 1);
    const unaligned = pool.subarray(1, 1 + encoded.byteLength);
    expect(unaligned.byteOffset % 4).not.toBe(0);
    expect(decodeVector(unaligned)).toEqual(vector);
  });

  it('treats a corrupt or empty entry as a cache miss', () => {
    expect(decodeVector(Buffer.from([1, 2, 3]))).toBeNull();
    expect(decodeVector(Buffer.alloc(0))).toBeNull();
  });
});
