**Voice pipeline** (latency, barge-in, turn detection, WER, task success, cost): not measured yet. Run `python -m vic_eval.replay` with provider keys, then `python -m vic_eval.report`.

**Retrieval** (labelled set, `python -m vic_eval.retrieval_eval`):

| Mode | Recall@1 | Recall@3 | Recall@5 | MRR | p50 latency | p95 latency |
|---|---|---|---|---|---|---|
| dense | 0.90 | 0.94 | 0.98 | 0.93 | 5 ms | 5 ms |
| hybrid | 0.90 | 1.00 | 1.00 | 0.95 | 6 ms | 7 ms |
| hybrid_rerank | 0.86 | 1.00 | 1.00 | 0.93 | 6 ms | 7 ms |

52 labelled queries; embeddings `local:Xenova/all-MiniLM-L6-v2`, rerank `heuristic`; setup: Windows 11 laptop; API, Postgres, Redis and Qdrant 1.20.2 on localhost; local Xenova/all-MiniLM-L6-v2 (q8 ONNX) embeddings; heuristic reranker (no LLM key); measured 2026-11-28 12:52.
