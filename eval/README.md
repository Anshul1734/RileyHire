# Evaluation harness

Runs the same scripted interviews and queries through each configuration and reports comparable numbers computed from data the app already stores. Install once:

```bash
pip install -e "eval[dev]"          # or reuse the agent's virtualenv
export VIC_API_URL=http://localhost:4000
```

The harness signs in as a dedicated eval user (`VIC_EVAL_EMAIL`, default `eval@vic.dev`, created on first run) so its sessions never mix with a real user's history, and records every run as an `EvalRun` that the web app's Metrics page can filter on.

## Retrieval: dense vs hybrid vs hybrid + rerank

```bash
python -m vic_eval.retrieval_eval --setup "laptop, local MiniLM, Qdrant 1.20 on localhost"
```

Uploads the sample resume, project notes and job description, then runs the 52 labelled queries in `data/eval/retrieval_labels.jsonl` (32 against the candidate's documents, identified by a phrase the relevant chunk must contain; 20 against the question bank, identified by question id). A warm-up pass caches query embeddings first, so measured latency compares search configurations. Reports recall@1/3/5, MRR and p50/p95 latency per mode. The reranker uses the API's LLM backend: with `LLM_PROVIDER=fake` it is a lexical stand-in, so measure `hybrid_rerank` with a real LLM key before drawing conclusions about it.

## Spoken scenarios: cascade vs speech-to-speech and other pipeline experiments

```bash
python -m vic_eval.replay --pipelines CASCADE,SPEECH_TO_SPEECH --repeats 3 \
  --label "baseline" --setup "laptop, home Wi-Fi, Deepgram + Claude"
python -m vic_eval.report
```

`data/eval/scenarios.json` holds 16 scripted candidates across the three interview types, including 6 scripted interruptions and 8 mid-answer pauses. Answers are synthesized once with OpenAI TTS or Deepgram Aura (`OPENAI_API_KEY` or `DEEPGRAM_API_KEY`) and cached in `eval/.cache/tts`; to use your own recordings instead, pass `--audio-dir` with `<scenario>-<step>-<segment>.wav` files. The harness joins each room through the same LiveKit path as a browser and records:

| Metric | Source |
|---|---|
| End-to-end and per-stage latency (p50/p95) | Agent-reported `TurnMetric` rows, via `/analytics/latency?evalRunId=` |
| Barge-in handled rate and median stop time | Client side: time from interruption start until the agent's state leaves `speaking` |
| Turn-detection errors per 100 answers | Premature replies during scripted pauses + replies slower than `--late-ms` |
| WER | Session transcript vs the scripted text |
| Task success | Session completed with a scorecard, at least the expected number of bank questions asked, no rubric leakage |
| Cost per session | Summed usage × `eval/pricing.json` (fill in your providers' prices) |

Other experiments reuse the same command with a different agent configuration (restart the agent worker with new environment, then run with a new `--label`):

- Hosted vs self-hosted STT: `STT_PROVIDER=openai STT_BASE_URL=http://<your-whisper-server>/v1`.
- Turn-detection thresholds: `MIN_ENDPOINTING_DELAY=0.3|0.5|0.8`.
- Interviewer model or effort: `INTERVIEWER_MODEL`, `INTERVIEWER_EFFORT`.

## Judge reliability

Listen to about 20 sessions, write your own scores in a CSV (see `manual_scores.example.csv`), then:

```bash
python -m vic_eval.judge_agreement eval/manual_scores.csv --email you@example.com --password ...
```

Reports Pearson and Spearman correlation and mean absolute error between your overall scores and the judge's, plus per-dimension Spearman where you scored dimensions.

## Report

`python -m vic_eval.report` writes `eval/results/results-latest.md` and `pipeline-latest.json`, renders `docs/latency-chart.png`, and replaces the section between `<!-- RESULTS:START -->` and `<!-- RESULTS:END -->` in the root README. Latency depends on network, provider load and hardware: always report the setup string with the numbers and run each scenario several times.
