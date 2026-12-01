"""Builds the two pipeline variants behind one interface.

CASCADE (default): VAD + turn detector -> streaming STT -> LLM with tools -> streaming TTS.
SPEECH_TO_SPEECH (experimental arm): one realtime model hears and speaks directly.

Both run the same InterviewerAgent and emit the same events, which is what makes
the evaluation fair. Providers are chosen by environment variables so the hosted
vs self-hosted STT/TTS experiments need no code changes: point STT_BASE_URL /
TTS_BASE_URL at an OpenAI-compatible server (e.g. faster-whisper or Kokoro) on
your own GPU or CPU.
"""

from __future__ import annotations

from typing import Any

from livekit.agents import NOT_GIVEN, AgentSession, APIConnectOptions, SessionConnectOptions, llm, stt, tts, vad
from livekit.agents.types import NotGivenOr
from livekit.agents.utils import is_given

# LiveKit plugins must be imported (registered) on the main thread at startup, not inside a job.
from livekit.plugins import anthropic, deepgram, openai
from livekit.plugins.turn_detector.multilingual import MultilingualModel

from .config import Settings


class InterviewerLLM(anthropic.LLM):
    """Anthropic LLM with an explicit effort level; short spoken replies need little deliberation."""

    def __init__(self, *, effort: str, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._effort = effort

    def chat(self, *, extra_kwargs: NotGivenOr[dict[str, Any]] = NOT_GIVEN, **kwargs: Any):  # type: ignore[override]
        extra = dict(extra_kwargs) if is_given(extra_kwargs) else {}
        extra.setdefault("output_config", {"effort": self._effort})
        return super().chat(extra_kwargs=extra, **kwargs)


def _anthropic_llm(settings: Settings) -> llm.LLM:
    return InterviewerLLM(
        model=settings.llm_model,
        effort=settings.llm_effort,
        caching="ephemeral",  # system prompt, tools and history are cached across turns
        max_tokens=2048,
    )


OPENING_PLACEHOLDER = "(The candidate has joined the call and is listening.)"


def ensure_user_turn(chat_ctx: llm.ChatContext) -> llm.ChatContext:
    """Returns a context with at least one user message.

    The interviewer speaks first, so its opening request has no user turn, and some hosted chat
    templates reject that (Qwen on Groq: "No user query found in messages"). The placeholder goes
    on a copy sent to the provider only; the session's history and the transcript are untouched.
    """
    if any(isinstance(item, llm.ChatMessage) and item.role == "user" for item in chat_ctx.items):
        return chat_ctx
    ctx = chat_ctx.copy()
    ctx.add_message(role="user", content=OPENING_PLACEHOLDER)
    return ctx


def recent_history(chat_ctx: llm.ChatContext, max_items: int) -> llm.ChatContext:
    """The instructions plus the last `max_items` conversation items, on a copy (0 keeps everything).

    LiveKit's truncate keeps the leading instructions and never starts on a tool result whose call
    was cut off, so the request stays well-formed.
    """
    if max_items <= 0 or len(chat_ctx.items) <= max_items:
        return chat_ctx
    return chat_ctx.copy().truncate(max_items=max_items)


class OpenAICompatibleLLM(openai.LLM):
    """OpenAI-compatible chat (Groq, Gemini, Ollama...) sized for free tiers.

    Tolerates the agent-speaks-first opening and, optionally, sends only recent history.
    """

    def __init__(self, *, history_items: int = 0, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._history_items = history_items

    def chat(self, *, chat_ctx: llm.ChatContext, **kwargs: Any):  # type: ignore[override]
        ctx = ensure_user_turn(recent_history(chat_ctx, self._history_items))
        return super().chat(chat_ctx=ctx, **kwargs)


def _openai_compatible_llm(settings: Settings) -> llm.LLM:
    return OpenAICompatibleLLM(
        history_items=settings.llm_history_items,
        model=settings.llm_model,
        base_url=settings.llm_base_url,
        # Local servers such as Ollama accept any key; hosted free tiers (Groq, Gemini) need a real one.
        api_key=settings.llm_api_key or "not-needed",
        max_completion_tokens=1024,  # spoken replies are short; headroom for models that reason first
        # e.g. "none" for Qwen on Groq (thinking off: ~0.2 s to first token), "low" for gpt-oss.
        reasoning_effort=settings.llm_reasoning_effort or NOT_GIVEN,  # type: ignore[arg-type]
        # Free tiers cap tokens per minute; the client waits out a 429 using Retry-After, which costs
        # a second or two late in a long interview instead of failing the turn.
        max_retries=2,
        prompt_cache_breakpoints=False,
        # Non-OpenAI hosts reject or ignore OpenAI's strict tool schemas (same as the plugin's own presets).
        _strict_tool_schema=False,
    )


def build_llm(settings: Settings) -> llm.LLM:
    if settings.llm_provider == "anthropic":
        return _anthropic_llm(settings)
    if settings.llm_provider == "openai_compatible":
        return _openai_compatible_llm(settings)
    if settings.llm_provider == "openai":
        return openai.LLM(model=settings.llm_model)
    raise ValueError(f"unknown LLM_PROVIDER_AGENT {settings.llm_provider!r}")


def build_stt(settings: Settings, vad_model: vad.VAD) -> stt.STT:
    if settings.stt_provider == "deepgram":
        return deepgram.STT(model=settings.stt_model or "nova-3", language="en-US")
    if settings.stt_provider == "openai":
        if settings.stt_base_url:
            # Self-hosted OpenAI-compatible transcription server: non-streaming, so VAD segments the audio.
            base = openai.STT(
                model=settings.stt_model or "Systran/faster-whisper-small",
                base_url=settings.stt_base_url,
                use_realtime=False,
            )
            return stt.StreamAdapter(stt=base, vad=vad_model)
        return openai.STT(model=settings.stt_model or "gpt-4o-mini-transcribe")
    raise ValueError(f"unknown STT_PROVIDER {settings.stt_provider!r}")


def build_tts(settings: Settings) -> tts.TTS:
    if settings.tts_provider == "deepgram":
        return deepgram.TTS(model=settings.tts_model or "aura-2-thalia-en")
    if settings.tts_provider == "openai":
        kwargs: dict[str, Any] = {
            "model": settings.tts_model or "gpt-4o-mini-tts",
            "voice": settings.tts_voice or "ash",
        }
        if settings.tts_base_url:
            kwargs["base_url"] = settings.tts_base_url
        return openai.TTS(**kwargs)
    raise ValueError(f"unknown TTS_PROVIDER {settings.tts_provider!r}")


def turn_detection(settings: Settings) -> Any:
    if settings.turn_detector == "multilingual":
        return MultilingualModel()
    if settings.turn_detector in ("vad", "stt"):
        return settings.turn_detector
    raise ValueError(f"unknown TURN_DETECTOR {settings.turn_detector!r}")


def connect_options(settings: Settings) -> SessionConnectOptions:
    """Tight timeouts with few retries: a stalled provider should trigger the recovery line, not silence."""
    return SessionConnectOptions(
        stt_conn_options=APIConnectOptions(max_retry=2, retry_interval=0.5, timeout=8.0),
        llm_conn_options=APIConnectOptions(max_retry=1, retry_interval=0.5, timeout=15.0),
        tts_conn_options=APIConnectOptions(max_retry=2, retry_interval=0.5, timeout=8.0),
        max_unrecoverable_errors=settings.max_consecutive_failures,
    )


class WarmComponents:
    """LLM and TTS created as soon as a job arrives, with their connections opening in the background.

    The opening line is the first thing a candidate hears. Measured from this deployment, the voice
    provider's websocket takes ~0.8 s to connect and the first audio arrives ~0.3 s later; started
    on demand that adds up to ~1.7 s before Riley speaks, warmed ~1 s ahead it is ~0.4 s. Starting
    the connections before the context fetch and room join gives them that head start.
    """

    def __init__(self, settings: Settings, pipeline: str) -> None:
        self.llm: llm.LLM | None = None
        self.tts: tts.TTS | None = None
        if pipeline == "SPEECH_TO_SPEECH":
            return
        self.llm = build_llm(settings)
        self.tts = build_tts(settings)
        for component in (self.tts, self.llm):
            try:
                component.prewarm()
            except Exception:  # warming is an optimisation; the session still connects on demand
                pass


def build_session(
    settings: Settings, pipeline: str, vad_model: vad.VAD, warm: WarmComponents | None = None
) -> AgentSession:
    if pipeline == "SPEECH_TO_SPEECH":
        return AgentSession(
            llm=openai.realtime.RealtimeModel(model=settings.realtime_model, voice=settings.realtime_voice),
            vad=vad_model,
            conn_options=connect_options(settings),
        )
    return AgentSession(
        stt=build_stt(settings, vad_model),
        llm=warm.llm if warm and warm.llm else build_llm(settings),
        tts=warm.tts if warm and warm.tts else build_tts(settings),
        vad=vad_model,
        turn_handling={
            "turn_detection": turn_detection(settings),
            "endpointing": {
                "min_delay": settings.min_endpointing_delay,
                "max_delay": settings.max_endpointing_delay,
            },
            "interruption": {"enabled": True, "min_duration": settings.min_interruption_duration},
        },
        conn_options=connect_options(settings),
    )
