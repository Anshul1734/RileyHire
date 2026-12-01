"""Agent settings, read once from the environment.

The agent holds no database credentials: it knows the API URL and a service
token, and LiveKit credentials to join rooms. Provider keys (Deepgram,
Anthropic, OpenAI) are read by their plugins from the standard env vars.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    return value if value not in (None, "") else default


def _float(name: str, default: float) -> float:
    return float(_env(name, str(default)))  # type: ignore[arg-type]


def _int(name: str, default: int) -> int:
    return int(_env(name, str(default)))  # type: ignore[arg-type]


@dataclass(frozen=True)
class Settings:
    api_url: str = field(default_factory=lambda: _env("VIC_API_URL", "http://localhost:4000") or "")
    service_token: str = field(default_factory=lambda: _env("AGENT_SERVICE_TOKEN", "") or "")
    agent_name: str = field(default_factory=lambda: _env("LIVEKIT_AGENT_NAME", "interviewer") or "")

    # Cascade pipeline providers
    stt_provider: str = field(default_factory=lambda: _env("STT_PROVIDER", "deepgram") or "")
    stt_model: str | None = field(default_factory=lambda: _env("STT_MODEL"))
    stt_base_url: str | None = field(default_factory=lambda: _env("STT_BASE_URL"))
    tts_provider: str = field(default_factory=lambda: _env("TTS_PROVIDER", "deepgram") or "")
    tts_model: str | None = field(default_factory=lambda: _env("TTS_MODEL"))
    tts_voice: str | None = field(default_factory=lambda: _env("TTS_VOICE"))
    tts_base_url: str | None = field(default_factory=lambda: _env("TTS_BASE_URL"))
    llm_provider: str = field(default_factory=lambda: _env("LLM_PROVIDER_AGENT", "anthropic") or "")
    llm_model: str = field(default_factory=lambda: _env("INTERVIEWER_MODEL", "claude-opus-5-5") or "")
    # Spoken replies are short; low effort keeps time-to-first-token inside the latency budget.
    llm_effort: str = field(default_factory=lambda: _env("INTERVIEWER_EFFORT", "low") or "")
    # LLM_PROVIDER_AGENT=openai_compatible: any OpenAI-compatible chat endpoint (Groq's free tier by
    # default; also Gemini, OpenRouter, Cerebras or a local Ollama). Shared with the API's judge.
    llm_base_url: str = field(default_factory=lambda: _env("LLM_BASE_URL", "https://api.groq.com/openai/v1") or "")
    llm_api_key: str | None = field(default_factory=lambda: _env("LLM_API_KEY"))
    llm_reasoning_effort: str | None = field(default_factory=lambda: _env("LLM_REASONING_EFFORT"))
    # Free tiers cap tokens per minute (Groq: 8,000), and every reply resends the whole prompt, so a
    # large prompt makes replies queue behind the limit. PROMPT_BUDGET=compact trims document
    # highlights and retrieval text; LLM_HISTORY_ITEMS sends only the last N conversation items
    # (0 = all). Main questions still never repeat: the API tracks which ones were asked.
    prompt_budget: str = field(default_factory=lambda: _env("PROMPT_BUDGET", "full") or "full")
    llm_history_items: int = field(default_factory=lambda: _int("LLM_HISTORY_ITEMS", 0))

    # Speech-to-speech arm
    realtime_model: str = field(default_factory=lambda: _env("REALTIME_MODEL", "gpt-realtime") or "")
    realtime_voice: str = field(default_factory=lambda: _env("REALTIME_VOICE", "marin") or "")

    # Turn detection: the knobs the turn-detection experiment sweeps.
    turn_detector: str = field(default_factory=lambda: _env("TURN_DETECTOR", "multilingual") or "")
    min_endpointing_delay: float = field(default_factory=lambda: _float("MIN_ENDPOINTING_DELAY", 0.5))
    max_endpointing_delay: float = field(default_factory=lambda: _float("MAX_ENDPOINTING_DELAY", 3.0))
    # Pre-started job processes; each loads its own models (~0.5 GB). Lower it on small hosts.
    idle_processes: int | None = field(default_factory=lambda: int(v) if (v := _env("AGENT_IDLE_PROCESSES")) else None)
    min_interruption_duration: float = field(default_factory=lambda: _float("MIN_INTERRUPTION_DURATION", 0.5))

    # Budgets and failure handling
    retrieval_timeout_s: float = field(default_factory=lambda: _float("AGENT_RETRIEVAL_TIMEOUT_S", 0.8))
    api_timeout_s: float = field(default_factory=lambda: _float("AGENT_API_TIMEOUT_S", 5.0))
    max_consecutive_failures: int = field(default_factory=lambda: _int("MAX_CONSECUTIVE_FAILURES", 3))
    wrap_up_seconds: int = field(default_factory=lambda: _int("WRAP_UP_SECONDS", 90))

    spill_dir: Path = field(default_factory=lambda: Path(_env("EVENT_SPILL_DIR", "./.event-spill") or "."))
    otel_endpoint: str | None = field(default_factory=lambda: _env("OTEL_EXPORTER_OTLP_ENDPOINT"))
    log_level: str = field(default_factory=lambda: _env("LOG_LEVEL", "INFO") or "INFO")

    def validate(self) -> None:
        if len(self.service_token) < 24:
            raise RuntimeError("AGENT_SERVICE_TOKEN must be set (at least 24 characters)")
