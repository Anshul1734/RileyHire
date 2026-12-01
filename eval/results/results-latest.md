**Voice pipeline** (latency, barge-in, turn detection, WER, task success, cost): not measured yet. Run `python -m vic_eval.replay` with provider keys, then `python -m vic_eval.report`.

**Retrieval** (labelled set, `python -m vic_eval.retrieval_eval`):

| Mode | Recall@1 | Recall@3 | Recall@5 | MRR | p50 latency | p95 latency |
|---|---|---|---|---|---|---|
| dense | 0.90 | 0.94 | 0.98 | 0.93 | 3 ms | 4 ms |
| hybrid | 0.90 | 0.98 | 1.00 | 0.95 | 4 ms | 6 ms |

52 labelled queries; embeddings `local:Xenova/all-MiniLM-L6-v2`, rerank `openai_compatible`; setup: Windows 11 laptop, Docker Desktop (WSL2); API, Postgres 17, Redis 7.4 and Qdrant 1.20.2 in containers; local all-MiniLM-L6-v2 (q8 ONNX) embeddings; measured 2026-12-01 10:13.
