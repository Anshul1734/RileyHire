import { createHash } from 'node:crypto';

/** Namespace for this project's deterministic Qdrant point ids. */
const NAMESPACE = '6f2b1c3e-8d4a-5f7b-9c1e-2a3b4c5d6e7f';

/**
 * RFC 4122 version-5 UUID. Point ids derived from (documentId, chunkIndex) make
 * re-ingestion replace points instead of duplicating them.
 */
export function uuidv5(name: string, namespace = NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export const pointIds = {
  chunk: (documentId: string, index: number) => uuidv5(`chunk:${documentId}:${index}`),
  question: (questionId: string) => uuidv5(`question:${questionId}`),
  memory: (sessionId: string) => uuidv5(`memory:${sessionId}`),
};
