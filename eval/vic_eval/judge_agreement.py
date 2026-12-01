"""Judge reliability: agreement between the LLM judge and your own manual scores.

    python -m vic_eval.judge_agreement eval/manual_scores.csv

The CSV has a header `session_id,manual_overall[,<dimension_key>...]` with your
own 0-100 overall score (and optionally 1-5 per rubric dimension) for about 20
sessions you have listened to. Sessions must belong to the account you sign in
with (--email/--password, default: the eval user).
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
from pathlib import Path

from .api import EVAL_EMAIL, EVAL_PASSWORD, Api
from .metrics import mean_absolute_error, pearson, spearman

ROOT = Path(__file__).resolve().parents[2]


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--email", default=EVAL_EMAIL)
    parser.add_argument("--password", default=EVAL_PASSWORD)
    args = parser.parse_args()

    rows = list(csv.DictReader(args.csv.open(encoding="utf-8")))
    manual, judge, per_dim = [], [], {}
    async with Api() as api:
        await api.login(args.email, args.password)
        for row in rows:
            detail = await api.request("GET", f"/sessions/{row['session_id']}")
            card = detail.get("scorecard")
            if not card:
                print(f"skip {row['session_id']}: no scorecard")
                continue
            manual.append(float(row["manual_overall"]))
            judge.append(float(card["overall"]))
            for d in card["rubric"]["dimensions"]:
                if row.get(d["key"]):
                    per_dim.setdefault(d["key"], ([], []))
                    per_dim[d["key"]][0].append(float(row[d["key"]]))
                    per_dim[d["key"]][1].append(float(d["score"]))
        results = {
            "sessions": len(manual),
            "pearson": pearson(manual, judge),
            "spearman": spearman(manual, judge),
            "meanAbsoluteError": mean_absolute_error(manual, judge),
            "dimensions": {k: {"n": len(m), "spearman": spearman(m, j)} for k, (m, j) in per_dim.items()},
        }
        run = await api.create_run("JUDGE", f"judge agreement ({len(manual)} sessions)", {"csv": args.csv.name})
        await api.finish_run(run["id"], results)

    out = ROOT / "eval/results"
    out.mkdir(parents=True, exist_ok=True)
    (out / "judge-latest.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
