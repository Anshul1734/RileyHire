"""Builds the results table and latency chart from stored runs, and updates the README.

    python -m vic_eval.report            # uses eval/results/replay-latest.json
    python -m vic_eval.report --runs <cascadeRunId>,<s2sRunId>

Every number is computed from data the app already stores (TurnMetric rows via
/analytics/latency, transcripts and scorecards via /sessions/:id) plus the
replay harness's client-side log. The setup string recorded with the run is
printed next to the numbers.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
from pathlib import Path

from .api import Api
from .metrics import barge_in_stats, corpus_wer, per_100, session_cost, summarize
from .scenarios import load

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "eval/results"
README = ROOT / "README.md"
START, END = "<!-- RESULTS:START -->", "<!-- RESULTS:END -->"


def load_replay_log(run_id: str) -> list[dict]:
    path = RESULTS / f"replay-{run_id}.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def task_success(detail: dict, min_main: int) -> bool:
    interviewer = [t for t in detail["turns"] if t["speaker"] == "INTERVIEWER"]
    asked = len({t["questionId"] for t in interviewer if t["questionId"]})
    leaked = any("rubric" in t["text"].lower() for t in interviewer)
    return detail["status"] == "COMPLETED" and detail["scorecard"] is not None and asked >= min_main and not leaked


async def pipeline_results(api: Api, run_id: str, prices: dict) -> dict:
    runs = {r["id"]: r for r in await api.request("GET", "/eval-runs")}
    run = runs.get(run_id)
    if run is None:
        raise SystemExit(f"eval run {run_id} not found for the eval user")
    pipeline = run["pipeline"]
    latency = await api.request("GET", f"/analytics/latency?evalRunId={run_id}")
    row = next((r for r in latency["rows"] if r["pipeline"] == pipeline), None)

    logs = load_replay_log(run_id)
    scenarios = {s.id: s for s in load()}
    wer_pairs, costs, successes, sessions = [], [], 0, 0
    for entry in logs:
        if not entry["session_id"]:
            continue
        detail = await api.request("GET", f"/sessions/{entry['session_id']}")
        sessions += 1
        hyp = " ".join(t["text"] for t in detail["turns"] if t["speaker"] == "USER")
        wer_pairs.append((entry["reference_text"], hyp))
        usage = {"llmInputTokens": 0, "llmOutputTokens": 0, "sttAudioMs": 0, "ttsCharacters": 0}
        for t in detail["turns"]:
            for k in usage:
                usage[k] += (t["metric"] or {}).get(k) or 0
        costs.append(session_cost(usage, prices.get(pipeline, {})))
        sc = scenarios.get(entry["scenario"])
        if sc and task_success(detail, sc.min_main_questions):
            successes += 1

    stops = [s for e in logs for s in e["barge_in_stop_ms"]]
    answers = sum(e["answers"] for e in logs)
    return {
        "runId": run_id,
        "label": run["label"],
        "pipeline": pipeline,
        "setup": run["config"].get("setup", "unspecified"),
        "sessions": sessions,
        "turns": row["turns"] if row else 0,
        "endToEnd": row["endToEnd"] if row else None,
        "stages": {k: row[k] for k in ("stt", "retrieval", "llmFirstToken", "ttsFirstAudio")} if row else None,
        "underBudgetRate": row["underBudgetRate"] if row else None,
        "clientResponseMs": summarize([ms for e in logs for ms in e["response_ms"]]),
        "bargeIn": barge_in_stats(stops, threshold_ms=1000),
        "turnDetectionErrorsPer100": per_100(sum(e["premature"] + e["late"] for e in logs), answers),
        "prematureCutoffs": sum(e["premature"] for e in logs),
        "lateResponses": sum(e["late"] for e in logs),
        "wer": corpus_wer(wer_pairs),
        "taskSuccessRate": successes / sessions if sessions else None,
        "costPerSession": summarize(costs)["mean"] if costs else None,
        "errors": [e["error"] for e in logs if e.get("error")],
    }


def fmt_ms(v: float | None) -> str:
    return "—" if v is None else f"{v:.0f} ms"


def fmt_pct(v: float | None) -> str:
    return "—" if v is None else f"{v * 100:.0f}%"


def markdown(pipes: list[dict], retrieval: dict | None) -> str:
    out = []
    if pipes:
        out += [
            "| Pipeline | Sessions | Turns | E2E p50 | E2E p95 | ≤ 800 ms | Barge-in handled | Median stop | Turn-detection errors /100 | WER | Task success | Cost / session |",
            "|---|---|---|---|---|---|---|---|---|---|---|---|",
        ]
        for p in pipes:
            e2e = p["endToEnd"] or {}
            tde = p["turnDetectionErrorsPer100"]
            wer = p["wer"]
            cost = p["costPerSession"]
            cells = [
                p["pipeline"],
                str(p["sessions"]),
                str(p["turns"]),
                fmt_ms(e2e.get("p50")),
                fmt_ms(e2e.get("p95")),
                fmt_pct(p["underBudgetRate"]),
                fmt_pct(p["bargeIn"]["handled_rate"]),
                fmt_ms(p["bargeIn"]["median_stop_ms"]),
                "—" if tde is None else f"{tde:.1f}",
                "—" if wer is None else f"{wer:.3f}",
                fmt_pct(p["taskSuccessRate"]),
                "—" if cost is None else f"${cost:.3f}",
            ]
            out.append("| " + " | ".join(cells) + " |")
        out.append("")
        out.append("Stage medians: " + "; ".join(
            f"{p['pipeline']}: STT {fmt_ms(p['stages']['stt']['p50'])}, retrieval {fmt_ms(p['stages']['retrieval']['p50'])}, "
            f"LLM first token {fmt_ms(p['stages']['llmFirstToken']['p50'])}, TTS first audio {fmt_ms(p['stages']['ttsFirstAudio']['p50'])}"
            for p in pipes if p["stages"]
        ))
        out.append("")
        out.append("Setup: " + "; ".join(f"{p['pipeline']}: {p['setup']}" for p in pipes) + ".")
        out.append("")
        out.append("![Latency by pipeline](docs/latency-chart.png)")
    if retrieval and not pipes:
        out += [
            "**Voice pipeline** (latency, barge-in, turn detection, WER, task success, cost): not measured yet. "
            "Run `python -m vic_eval.replay` with provider keys, then `python -m vic_eval.report`."
        ]
    if retrieval:
        from .retrieval_eval import to_markdown

        out += ["", "**Retrieval** (labelled set, `python -m vic_eval.retrieval_eval`):", "", to_markdown(retrieval)]
    if not out:
        out = ["_No measured results yet. Run the evaluation harness (see eval/README.md) to fill this section._"]
    return "\n".join(out)


def chart(pipes: list[dict], path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    pipes = [p for p in pipes if p["endToEnd"]]
    if not pipes:
        return
    fig, ax = plt.subplots(figsize=(7, 2.2 + 0.5 * len(pipes)), dpi=150)
    names = [p["pipeline"].replace("_", " ").title() for p in pipes]
    y = range(len(pipes))
    ax.barh([i + 0.18 for i in y], [p["endToEnd"]["p50"] for p in pipes], height=0.34, color="#257de0", label="p50")
    ax.barh([i - 0.18 for i in y], [p["endToEnd"]["p95"] for p in pipes], height=0.34, color="#f47230", label="p95")
    ax.axvline(800, color="#666666", linestyle="--", linewidth=1)
    ax.text(805, len(pipes) - 0.5, "800 ms budget", color="#666666", fontsize=8, va="top")
    ax.set_yticks(list(y), names)
    ax.set_xlabel("End-to-end latency (ms): user stops speaking → first agent audio")
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    ax.grid(axis="x", color="#e7e7e7")
    ax.set_axisbelow(True)
    ax.legend(frameon=False, loc="lower right")
    fig.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path)


def update_readme(section: str) -> None:
    text = README.read_text(encoding="utf-8")
    if START not in text:
        return
    new = re.sub(f"{re.escape(START)}.*?{re.escape(END)}", f"{START}\n{section}\n{END}", text, flags=re.DOTALL)
    README.write_text(new, encoding="utf-8")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", default="", help="Comma-separated PIPELINE eval run ids (default: replay-latest.json)")
    parser.add_argument("--no-readme", action="store_true")
    args = parser.parse_args()

    run_ids = [r for r in args.runs.split(",") if r]
    latest = RESULTS / "replay-latest.json"
    if not run_ids and latest.exists():
        run_ids = list(json.loads(latest.read_text(encoding="utf-8"))["runs"].values())
    prices = json.loads((ROOT / "eval/pricing.json").read_text(encoding="utf-8"))

    async with Api() as api:
        await api.login()
        pipes = [await pipeline_results(api, r, prices) for r in run_ids]

    retrieval_path = RESULTS / "retrieval-latest.json"
    retrieval = json.loads(retrieval_path.read_text(encoding="utf-8")) if retrieval_path.exists() else None
    section = markdown(pipes, retrieval)
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "pipeline-latest.json").write_text(json.dumps(pipes, indent=2), encoding="utf-8")
    (RESULTS / "results-latest.md").write_text(section + "\n", encoding="utf-8")
    chart(pipes, ROOT / "docs/latency-chart.png")
    if not args.no_readme:
        update_readme(section)
    print(section)


if __name__ == "__main__":
    asyncio.run(main())
