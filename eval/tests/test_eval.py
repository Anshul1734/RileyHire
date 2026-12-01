import json
import math

import pytest

from vic_eval import metrics as m
from vic_eval.report import markdown, task_success
from vic_eval.retrieval_eval import ROOT, is_relevant, load_labels, to_markdown
from vic_eval.scenarios import Step, load


def test_recall_and_mrr():
    ranks = [1, 3, None, 2]
    assert m.recall_at_k(ranks, 1) == 0.25
    assert m.recall_at_k(ranks, 3) == 0.75
    assert m.mean_reciprocal_rank(ranks) == pytest.approx((1 + 1 / 3 + 0 + 0.5) / 4)
    assert m.first_relevant_rank([False, True, True]) == 2
    assert m.first_relevant_rank([False]) is None


def test_percentile_matches_postgres_percentile_cont():
    assert m.percentile([640, 910], 0.5) == 775
    assert m.percentile([640, 910], 0.95) == pytest.approx(896.5)
    assert m.percentile([], 0.5) is None


def test_word_error_rate():
    assert m.word_error_rate("I built a Kafka consumer", "I built a Kafka consumer.") == 0
    assert m.word_error_rate("cut latency by 40%", "cut latency by 40 percent") == 0
    assert m.word_error_rate("one two three four", "one three four five") == pytest.approx(0.5)
    assert m.corpus_wer([("a b c d", "a b c d"), ("e f", "e g")]) == pytest.approx(1 / 6)


def test_correlations():
    xs = [10, 20, 30, 40, 50]
    assert m.pearson(xs, [12, 19, 33, 41, 48]) > 0.98
    assert m.spearman(xs, [5, 4, 3, 2, 1]) == pytest.approx(-1)
    assert m.spearman([1, 2, 2, 3], [1, 2, 3, 4]) == pytest.approx(0.9486, abs=1e-3)  # ties averaged
    assert m.pearson([1, 1, 1], [1, 2, 3]) is None
    assert m.mean_absolute_error([60, 70], [65, 60]) == 7.5


def test_barge_in_and_cost():
    stats = m.barge_in_stats([300, 1500, None, 450], threshold_ms=1000)
    assert stats["handled_rate"] == 0.5
    assert stats["median_stop_ms"] == 450
    cost = m.session_cost({"llmInputTokens": 1_000_000, "llmOutputTokens": 50_000, "sttAudioMs": 120_000, "ttsCharacters": 0},
                          {"llm_input_per_mtok": 4, "llm_output_per_mtok": 20, "stt_per_minute": 0.01})
    assert cost == pytest.approx(4 + 1 + 0.02)
    assert m.per_100(3, 60) == 5


def test_scenarios_load_and_split_at_pauses():
    scenarios = load()
    assert 15 <= len(scenarios) <= 20
    assert sum(1 for s in scenarios for st in s.steps if st.kind == "interrupt") >= 5
    step = Step(kind="answer", text="one two three four five six", pauses=[{"afterWord": 2, "ms": 1500}, {"afterWord": 4, "ms": 800}])
    assert step.segments() == [("one two", 1500), ("three four", 800), ("five six", 0)]
    assert Step(kind="answer", text="a b", pauses=[{"afterWord": 9, "ms": 500}]).segments() == [("a b", 500)]


def test_labelled_set_and_relevance():
    labels = load_labels(ROOT / "data/eval/retrieval_labels.jsonl")
    assert 45 <= len(labels) <= 60
    uc = next(lb for lb in labels if lb["collection"] == "user_context")
    assert is_relevant(uc, {"id": "x", "text": f"... {uc['relevantContains'][0]} ..."})
    qb = next(lb for lb in labels if lb["collection"] == "question_bank")
    assert is_relevant(qb, {"id": qb["relevantIds"][0], "text": ""})
    bank = {json.loads(x)["id"] for x in (ROOT / "data/question_bank/questions.jsonl").read_text(encoding="utf-8").splitlines()}
    assert all(i in bank for lb in labels if lb["collection"] == "question_bank" for i in lb["relevantIds"])


def test_task_success_rules():
    detail = {
        "status": "COMPLETED",
        "scorecard": {"overall": 60},
        "turns": [
            {"speaker": "INTERVIEWER", "text": "Q1", "questionId": "bh-001"},
            {"speaker": "INTERVIEWER", "text": "Q2", "questionId": "bh-002"},
        ],
    }
    assert task_success(detail, 2)
    assert not task_success(detail, 3)
    detail["turns"].append({"speaker": "INTERVIEWER", "text": "The rubric says...", "questionId": None})
    assert not task_success(detail, 2)


def test_markdown_renders_without_results():
    assert "No measured results" in markdown([], None)
    retrieval = {
        "labels": 2, "setup": "test", "measuredAt": "now",
        "config": {"embeddingProvider": "hash:v1", "rerankBackend": "heuristic"},
        "modes": [{"mode": "dense", "recallAtK": {"1": 0.5, "5": 1.0}, "mrr": 0.75, "latencyP50Ms": 10, "latencyP95Ms": 20}],
    }
    assert "| dense | 0.50 | 1.00 | 0.75 | 10 ms | 20 ms |" in to_markdown(retrieval)
    assert not math.isnan(0.0)
