import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from './embedding.provider.js';
import { l2normalize } from './embedding.provider.js';

/**
 * Open sentence-embedding model run in-process with transformers.js (ONNX).
 * No API key needed; the model (~25 MB quantized) downloads on first use and is cached.
 */
export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly id: string;
  readonly dimensions = 384;
  private extractor: Promise<(texts: string[], opts: object) => Promise<{ tolist(): number[][] }>> | null = null;

  constructor(
    private readonly model = 'Xenova/all-MiniLM-L6-v2',
    private readonly cacheDir = './.cache/transformers',
  ) {
    this.id = `local:${model}`;
  }

  private load() {
    this.extractor ??= (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = this.cacheDir;
      const extractor = await pipeline('feature-extraction', this.model, { dtype: 'q8' });
      return extractor as unknown as (texts: string[], opts: object) => Promise<{ tolist(): number[][] }>;
    })();
    return this.extractor;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.load();
    const output = await extractor(texts, { pooling: 'mean', normalize: true });
    return output.tolist();
  }
}

/** OpenAI-compatible embeddings endpoint (OpenAI, or a self-hosted server that speaks the same API). */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly id: string;
  readonly dimensions: number;

  constructor(
    private readonly apiKey: string,
    private readonly model = 'text-embedding-3-small',
    private readonly baseUrl = 'https://api.openai.com/v1',
  ) {
    this.id = `openai:${model}`;
    this.dimensions = model.includes('large') ? 3072 : 1536;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`OpenAI embeddings failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { data: { index: number; embedding: number[] }[] };
    return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
}

/** Voyage AI embeddings; distinguishes query vs document inputs. */
export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly id: string;
  readonly dimensions = 1024;

  constructor(
    private readonly apiKey: string,
    private readonly model = 'voyage-3.5-lite',
  ) {
    this.id = `voyage:${model}`;
  }

  async embed(texts: string[], purpose: 'document' | 'query'): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.model, input: texts, input_type: purpose }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Voyage embeddings failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { data: { index: number; embedding: number[] }[] };
    return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
}

/**
 * Deterministic hashed bag-of-words vectors. Not semantically meaningful; used by
 * tests and CI so the pipeline runs without downloading a model or calling an API.
 */
export class HashEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'hash:v1';
  constructor(readonly dimensions = 256) {}

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const v: number[] = Array.from({ length: this.dimensions }, () => 0);
      for (const token of text.toLowerCase().match(/[a-z0-9+#]+/g) ?? []) {
        const h = createHash('md5').update(token).digest();
        v[h.readUInt32LE(0) % this.dimensions] += h[4] & 1 ? 1 : -1;
      }
      return l2normalize(v);
    });
  }
}
