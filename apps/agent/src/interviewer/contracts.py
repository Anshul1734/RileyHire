"""Pydantic mirrors of the zod contracts in packages/contracts.

tests/test_contracts.py validates payloads built from these models against the
JSON Schema exported from zod, so the two sides cannot drift silently.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

Speaker = Literal["USER", "INTERVIEWER"]
Collection = Literal["question_bank", "user_context", "session_memory"]
Pipeline = Literal["CASCADE", "SPEECH_TO_SPEECH"]
AgentStateName = Literal["initializing", "listening", "thinking", "speaking"]
EndReason = Literal["completed", "time_limit", "user_left", "error", "conduct"]
Phase = Literal["opening", "main", "closing", "ended"]


class _Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    def wire(self) -> dict:
        return self.model_dump(by_alias=True, exclude_none=True)


class StageTimings(_Model):
    stt_ms: int = Field(ge=0)
    retrieval_ms: int | None = Field(default=None, ge=0)
    llm_first_token_ms: int = Field(ge=0)
    tts_first_audio_ms: int = Field(ge=0)
    end_to_end_ms: int = Field(ge=0)
    barge_in: bool = False


class Usage(_Model):
    llm_input_tokens: int | None = None
    llm_output_tokens: int | None = None
    stt_audio_ms: int | None = None
    tts_characters: int | None = None


class TurnEvent(_Model):
    type: Literal["turn"] = "turn"
    session_id: str
    index: int = Field(ge=0)
    speaker: Speaker
    text: str
    started_at_ms: int = Field(ge=0)
    ended_at_ms: int | None = None
    metrics: StageTimings | None = None
    usage: Usage | None = None
    question_id: str | None = None


class CaptionEvent(_Model):
    type: Literal["caption"] = "caption"
    session_id: str
    speaker: Speaker
    text: str
    final: bool


class AgentStateEvent(_Model):
    type: Literal["agent_state"] = "agent_state"
    session_id: str
    state: AgentStateName


class SessionEndEvent(_Model):
    type: Literal["session_end"] = "session_end"
    session_id: str
    reason: EndReason
    detail: str | None = None


AgentEvent = TurnEvent | CaptionEvent | AgentStateEvent | SessionEndEvent


class ChunkSource(_Model):
    collection: Collection
    document_id: str | None = None
    kind: str | None = None
    section: str | None = None
    question_id: str | None = None
    topic: str | None = None
    session_id: str | None = None


class RetrievedChunk(_Model):
    id: str
    text: str
    score: float
    source: ChunkSource


class RetrieveResponse(_Model):
    chunks: list[RetrievedChunk]
    mode: str
    latency_ms: int
    timed_out: bool


class InterviewQuestion(_Model):
    id: str
    text: str
    topic: str
    difficulty: str
    follow_ups: list[str]


class NextQuestionResponse(_Model):
    question: InterviewQuestion | None
    main_questions_asked: int


class InterviewState(_Model):
    next_turn_index: int = 0
    phase: Phase = "opening"
    asked_question_ids: list[str] = Field(default_factory=list)
    main_questions_asked: int = 0
    topics_covered: list[str] = Field(default_factory=list)
    started_at_epoch_ms: int | None = None
    consecutive_failures: int = 0


class SessionContext(_Model):
    session_id: str
    role: str
    company: str | None
    interview_type: Literal["BEHAVIORAL", "DSA_DISCUSSION", "PROJECT_DEEP_DIVE"]
    track: Literal["SOFTWARE", "AI_ML", "DATA"]
    pipeline: Pipeline
    time_limit_sec: int
    target_main_questions: int
    resume_highlights: list[RetrievedChunk]
    job_description_highlights: list[RetrievedChunk]
    weak_areas: list[str]
    opening_questions: list[InterviewQuestion]
    state: InterviewState | None
    traceparent: str | None = None
    user_hash: str | None = None


class DispatchMetadata(_Model):
    session_id: str
    pipeline: Pipeline = "CASCADE"
    traceparent: str | None = None
    eval_run_id: str | None = None
