"""Metric definitions used by every evaluation script. Pure functions, unit tested."""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Sequence

# --------------------------------------------------------------------------- retrieval


def first_relevant_rank(retrieved: Sequence[bool]) -> int | None:
    """1-based rank of the first relevant result, or None."""
    for i, rel in enumerate(retrieved, 1):
        if rel:
            return i
    return None


def recall_at_k(ranks: Iterable[int | None], k: int) -> float:
    """Share of queries whose first relevant result is within the top k (hit rate; each query
    in the labelled set has one target, so this equals recall@k)."""
    ranks = list(ranks)
    if not ranks:
        return 0.0
    return sum(1 for r in ranks if r is not None and r <= k) / len(ranks)


def mean_reciprocal_rank(ranks: Iterable[int | None]) -> float:
    ranks = list(ranks)
    if not ranks:
        return 0.0
    return sum(1 / r for r in ranks if r is not None) / len(ranks)


# --------------------------------------------------------------------------- latency


def percentile(values: Sequence[float], p: float) -> float | None:
    """Linear-interpolated percentile, matching Postgres percentile_cont."""
    if not values:
        return None
    xs = sorted(values)
    if len(xs) == 1:
        return float(xs[0])
    pos = (len(xs) - 1) * p
    lo, hi = math.floor(pos), math.ceil(pos)
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)


def summarize(values: Sequence[float]) -> dict:
    return {
        "n": len(values),
        "p50": percentile(values, 0.5),
        "p95": percentile(values, 0.95),
        "mean": sum(values) / len(values) if values else None,
    }


# --------------------------------------------------------------------------- speech


_PUNCT = re.compile(r"[^\w\s']")


def normalize_words(text: str) -> list[str]:
    """Lowercase, strip punctuation, expand a few spoken-number forms STT engines disagree on."""
    text = text.lower().replace("%", " percent").replace("-", " ")
    return _PUNCT.sub(" ", text).split()


def word_error_rate(reference: str, hypothesis: str) -> float:
    """Levenshtein distance over words divided by reference length."""
    ref, hyp = normalize_words(reference), normalize_words(hypothesis)
    if not ref:
        return 0.0 if not hyp else 1.0
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h))
        prev = cur
    return prev[-1] / len(ref)


def corpus_wer(pairs: Iterable[tuple[str, str]]) -> float | None:
    """WER over all pairs, weighted by reference length (the standard corpus-level definition)."""
    errors = words = 0
    for ref, hyp in pairs:
        n = len(normalize_words(ref))
        errors += word_error_rate(ref, hyp) * n
        words += n
    return errors / words if words else None


# --------------------------------------------------------------------------- conversation


def barge_in_stats(stop_times_ms: Sequence[float | None], threshold_ms: float) -> dict:
    """stop_times_ms: per scripted interruption, how long the agent kept talking (None = never stopped)."""
    stopped = [t for t in stop_times_ms if t is not None]
    return {
        "interruptions": len(stop_times_ms),
        "handled_rate": (sum(1 for t in stopped if t <= threshold_ms) / len(stop_times_ms)) if stop_times_ms else None,
        "median_stop_ms": percentile(stopped, 0.5),
    }


def per_100(count: int, turns: int) -> float | None:
    return 100 * count / turns if turns else None


# --------------------------------------------------------------------------- judge reliability


def pearson(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    n = len(xs)
    if n < 3 or n != len(ys):
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True))
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    if sxx == 0 or syy == 0:
        return None
    return sxy / math.sqrt(sxx * syy)


def _ranks(values: Sequence[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2 + 1  # average rank for ties
        for k in range(i, j + 1):
            ranks[order[k]] = avg
        i = j + 1
    return ranks


def spearman(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    if len(xs) < 3 or len(xs) != len(ys):
        return None
    return pearson(_ranks(xs), _ranks(ys))


def mean_absolute_error(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    if not xs or len(xs) != len(ys):
        return None
    return sum(abs(x - y) for x, y in zip(xs, ys, strict=True)) / len(xs)


# --------------------------------------------------------------------------- cost


def session_cost(usage: dict, prices: dict) -> float:
    """usage: summed llmInputTokens, llmOutputTokens, sttAudioMs, ttsCharacters for one session.
    prices: per-million-token LLM prices, per-minute STT, per-million-character TTS (see eval/pricing.json)."""
    return (
        usage.get("llmInputTokens", 0) / 1e6 * prices.get("llm_input_per_mtok", 0)
        + usage.get("llmOutputTokens", 0) / 1e6 * prices.get("llm_output_per_mtok", 0)
        + usage.get("sttAudioMs", 0) / 60_000 * prices.get("stt_per_minute", 0)
        + usage.get("ttsCharacters", 0) / 1e6 * prices.get("tts_per_mchar", 0)
    )
