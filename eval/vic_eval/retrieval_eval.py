"""Retrieval benchmark: recall@k and MRR for dense, hybrid and hybrid+rerank.

    python -m vic_eval.retrieval_eval --setup "laptop, local MiniLM, Qdrant 1.20"

Runs the labelled set (data/eval/retrieval_labels.jsonl) through the API's
/retrieval/search as the eval user, after uploading the sample resume, project
notes and job description. A warm-up pass embeds every query first, so the
measured latency compares search configurations rather than embedding calls.
Results are written to eval/results/ and posted as a RETRIEVAL eval run, which
the dashboard's Metrics page shows.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import time
from pathlib import Path

from .api import Api
from .metrics import first_relevant_rank, mean_reciprocal_rank, percentile, recall_at_k

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = {
    "RESUME": ROOT / "data/samples/resume.md",
    "NOTES": ROOT / "data/samples/project_notes.md",
    "JOB_DESCRIPTION": ROOT / "data/samples/job_description.md",
}


def load_labels(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def is_relevant(label: dict, chunk: dict) -> bool:
    if label["collection"] == "question_bank":
        return chunk["id"] in label["relevantIds"]
    return any(s in chunk["text"] for s in label["relevantContains"])


async def run_mode(api: Api, labels: list[dict], mode: str, k: int) -> dict:
    ranks: list[int | None] = []
    latencies: list[float] = []
    by_collection: dict[str, list[int | None]] = {}
    misses = []
    for label in labels:
        res = await api.request(
            "POST",
            "/retrieval/search",
            json={"query": label["query"], "collection": label["collection"], "k": k, "mode": mode, "noTimeout": True},
        )
        rank = first_relevant_rank([is_relevant(label, c) for c in res["chunks"]])
        ranks.append(rank)
        by_collection.setdefault(label["collection"], []).append(rank)
        latencies.append(res["latencyMs"])
        if rank is None:
            misses.append(label["id"])
    return {
        "mode": mode,
        "queries": len(labels),
        "recallAtK": {str(n): round(recall_at_k(ranks, n), 3) for n in (1, 3, 5) if n <= k},
        "mrr": round(mean_reciprocal_rank(ranks), 3),
        "latencyP50Ms": percentile(latencies, 0.5),
        "latencyP95Ms": percentile(latencies, 0.95),
        "byCollection": {
            c: {"recallAt1": round(recall_at_k(r, 1), 3), "recallAt5": round(recall_at_k(r, 5), 3), "mrr": round(mean_reciprocal_rank(r), 3)}
            for c, r in by_collection.items()
        },
        "misses": misses,
    }


def to_markdown(results: dict) -> str:
    modes = results["modes"]
    ks = list(modes[0]["recallAtK"].keys())
    lines = [
        "| Mode | " + " | ".join(f"Recall@{k}" for k in ks) + " | MRR | p50 latency | p95 latency |",
        "|---|" + "---|" * (len(ks) + 3),
    ]
    for m in modes:
        cells = " | ".join(f"{m['recallAtK'][k]:.2f}" for k in ks)
        lines.append(f"| {m['mode']} | {cells} | {m['mrr']:.2f} | {m['latencyP50Ms']:.0f} ms | {m['latencyP95Ms']:.0f} ms |")
    cfg = results["config"]
    lines.append("")
    lines.append(
        f"{results['labels']} labelled queries; embeddings `{cfg['embeddingProvider']}`, rerank `{cfg['rerankBackend']}`; "
        f"setup: {results['setup']}; measured {results['measuredAt']}."
    )
    return "\n".join(lines)


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=None, help="API base URL (default $VIC_API_URL or http://localhost:4000)")
    parser.add_argument("--labels", type=Path, default=ROOT / "data/eval/retrieval_labels.jsonl")
    parser.add_argument("--modes", default="dense,hybrid,hybrid_rerank")
    parser.add_argument("--k", type=int, default=5)
    parser.add_argument("--setup", default="unspecified", help="Describe hardware/network; reported with every number")
    parser.add_argument("--out", type=Path, default=ROOT / "eval/results")
    parser.add_argument("--no-post", action="store_true", help="Do not record the run in the API")
    args = parser.parse_args()

    labels = load_labels(args.labels)
    async with Api(args.api) if args.api else Api() as api:
        await api.login()
        target = await api.ensure_target("Backend Software Engineer", "SOFTWARE", "BEHAVIORAL", "Acme Cloud")
        await api.ensure_documents(SAMPLES, target_id=target["id"])
        config = await api.request("GET", "/retrieval/config")

        # Warm-up: embed every query once so the timed passes hit the query-embedding cache.
        for label in labels:
            await api.request(
                "POST", "/retrieval/search", json={"query": label["query"], "collection": label["collection"], "k": 1, "noTimeout": True}
            )

        modes = [await run_mode(api, labels, m, args.k) for m in args.modes.split(",")]
        results = {
            "labels": len(labels),
            "k": args.k,
            "setup": args.setup,
            "config": config,
            "measuredAt": time.strftime("%Y-%m-%d %H:%M", time.localtime()),
            "modes": modes,
        }
        if not args.no_post:
            run = await api.create_run("RETRIEVAL", f"retrieval {results['measuredAt']}", {"modes": args.modes, "k": args.k, **config})
            await api.finish_run(run["id"], results)
            results["runId"] = run["id"]

    args.out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    (args.out / f"retrieval-{stamp}.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    (args.out / "retrieval-latest.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    (args.out / "retrieval-latest.md").write_text(to_markdown(results) + "\n", encoding="utf-8")
    print(to_markdown(results))


if __name__ == "__main__":
    asyncio.run(main())
