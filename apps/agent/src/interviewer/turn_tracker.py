"""Turns a stream of conversation items into indexed TurnEvents with stage timings.

LiveKit attaches per-message metrics (seconds) to each ChatMessage:
  user messages:      transcription_delay, end_of_turn_delay, started/stopped_speaking_at
  assistant messages: llm_node_ttft, tts_node_ttfb, e2e_latency, started/stopped_speaking_at
This class maps them onto the API's StageTimings (milliseconds) and adds what
LiveKit does not know: time spent in our retrieval tool, token usage, and the
bank question the turn asked.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from .contracts import StageTimings, TurnEvent, Usage


def _ms(seconds: Any) -> int | None:
    if seconds is None:
        return None
    try:
        return max(0, round(float(seconds) * 1000))
    except (TypeError, ValueError):
        return None


@dataclass
class _Accumulators:
    retrieval_ms: int = 0
    retrieval_calls: int = 0
    llm_input_tokens: int = 0
    llm_output_tokens: int = 0
    stt_audio_ms: int = 0
    tts_characters: int = 0
    realtime_ttft_ms: int | None = None
    question_id: str | None = None

    def usage(self) -> Usage | None:
        if not (self.llm_input_tokens or self.llm_output_tokens or self.stt_audio_ms or self.tts_characters):
            return None
        return Usage(
            llm_input_tokens=self.llm_input_tokens or None,
            llm_output_tokens=self.llm_output_tokens or None,
            stt_audio_ms=self.stt_audio_ms or None,
            tts_characters=self.tts_characters or None,
        )


@dataclass
class TurnTracker:
    session_id: str
    next_index: int
    session_epoch_s: float
    pipeline: str = "CASCADE"
    _acc: _Accumulators = field(default_factory=_Accumulators)
    _last_user_stt_ms: int | None = None
    _user_spoke_since_reply: bool = False

    @property
    def pending_index(self) -> int:
        """Index the next item will get: during generation, the reply being produced."""
        return self.next_index

    def _rel_ms(self, epoch_s: float | None) -> int | None:
        if epoch_s is None:
            return None
        return max(0, round((epoch_s - self.session_epoch_s) * 1000))

    # -- inputs gathered while a reply is being produced -------------------

    def add_retrieval(self, latency_ms: int) -> None:
        self._acc.retrieval_ms += max(0, latency_ms)
        self._acc.retrieval_calls += 1

    def add_llm_usage(self, prompt_tokens: int, completion_tokens: int) -> None:
        self._acc.llm_input_tokens += max(0, prompt_tokens)
        self._acc.llm_output_tokens += max(0, completion_tokens)

    def add_stt_audio(self, seconds: float) -> None:
        self._acc.stt_audio_ms += _ms(seconds) or 0

    def add_tts_characters(self, n: int) -> None:
        self._acc.tts_characters += max(0, n)

    def set_realtime_ttft(self, seconds: float) -> None:
        if self._acc.realtime_ttft_ms is None and seconds >= 0:
            self._acc.realtime_ttft_ms = _ms(seconds)

    def set_question(self, question_id: str) -> None:
        self._acc.question_id = question_id

    # -- conversation items ------------------------------------------------

    def on_user_message(self, text: str, metrics: Mapping[str, Any], created_at: float) -> TurnEvent | None:
        if not text.strip():
            return None
        self._last_user_stt_ms = _ms(metrics.get("transcription_delay"))
        self._user_spoke_since_reply = True
        event = TurnEvent(
            session_id=self.session_id,
            index=self.next_index,
            speaker="USER",
            text=text.strip(),
            started_at_ms=self._rel_ms(metrics.get("started_speaking_at") or created_at) or 0,
            ended_at_ms=self._rel_ms(metrics.get("stopped_speaking_at")),
        )
        self.next_index += 1
        return event

    def on_assistant_message(
        self, text: str, metrics: Mapping[str, Any], interrupted: bool, created_at: float
    ) -> TurnEvent | None:
        if not text.strip():
            return None
        timings = self._timings(metrics, interrupted)
        acc = self._acc
        event = TurnEvent(
            session_id=self.session_id,
            index=self.next_index,
            speaker="INTERVIEWER",
            text=text.strip(),
            started_at_ms=self._rel_ms(metrics.get("started_speaking_at") or created_at) or 0,
            ended_at_ms=self._rel_ms(metrics.get("stopped_speaking_at")),
            metrics=timings,
            usage=acc.usage(),
            question_id=acc.question_id,
        )
        self.next_index += 1
        self._acc = _Accumulators()
        self._user_spoke_since_reply = False
        return event

    def _timings(self, metrics: Mapping[str, Any], interrupted: bool) -> StageTimings | None:
        """Stage timings exist only for replies to the user: the opening line has no user turn to measure from."""
        e2e = _ms(metrics.get("e2e_latency"))
        if e2e is None or not self._user_spoke_since_reply:
            return None
        llm = _ms(metrics.get("llm_node_ttft"))
        if llm is None:
            llm = self._acc.realtime_ttft_ms  # speech-to-speech: the model's own time to first token
        tts = _ms(metrics.get("tts_node_ttfb"))
        return StageTimings(
            stt_ms=self._last_user_stt_ms or 0,
            retrieval_ms=self._acc.retrieval_ms if self._acc.retrieval_calls else None,
            llm_first_token_ms=llm or 0,
            # A speech-to-speech model emits audio directly, so there is no separate TTS stage.
            tts_first_audio_ms=tts or 0,
            end_to_end_ms=e2e,
            barge_in=interrupted,
        )
