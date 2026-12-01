"""Contract tests: what the agent sends must validate against the API's zod schemas (exported as JSON Schema)."""

import jsonschema
import pytest

from interviewer.contracts import (
    AgentStateEvent,
    CaptionEvent,
    DispatchMetadata,
    InterviewState,
    SessionContext,
    SessionEndEvent,
    StageTimings,
    TurnEvent,
    Usage,
)
from interviewer.turn_tracker import TurnTracker


def validate(schema_doc: dict, payload: dict) -> None:
    jsonschema.validate(payload, schema_doc, cls=jsonschema.Draft202012Validator)


def sample_events():
    tracker = TurnTracker(session_id="sess_1", next_index=0, session_epoch_s=1_000.0)
    user = tracker.on_user_message(
        "I built a Kafka consumer.",
        {"transcription_delay": 0.12, "started_speaking_at": 1_002.0, "stopped_speaking_at": 1_005.5},
        1_005.6,
    )
    tracker.add_retrieval(80)
    tracker.add_llm_usage(1200, 40)
    tracker.set_question("bh-001")
    reply = tracker.on_assistant_message(
        "Why Kafka?",
        {"llm_node_ttft": 0.31, "tts_node_ttfb": 0.14, "e2e_latency": 0.69, "started_speaking_at": 1_006.2},
        False,
        1_006.0,
    )
    return [
        user,
        reply,
        CaptionEvent(session_id="sess_1", speaker="USER", text="I built", final=False),
        AgentStateEvent(session_id="sess_1", state="speaking"),
        SessionEndEvent(session_id="sess_1", reason="completed"),
    ]


def test_event_batch_matches_api_schema(schema):
    events = sample_events()
    validate(schema("agent-event-batch"), {"events": [e.wire() for e in events]})


def test_minimal_turn_without_metrics_is_valid(schema):
    turn = TurnEvent(session_id="s", index=0, speaker="INTERVIEWER", text="Hi there", started_at_ms=0)
    validate(schema("agent-event-batch"), {"events": [turn.wire()]})


def test_turn_with_full_usage_is_valid(schema):
    turn = TurnEvent(
        session_id="s",
        index=3,
        speaker="INTERVIEWER",
        text="Next question",
        started_at_ms=12_000,
        ended_at_ms=14_000,
        metrics=StageTimings(stt_ms=100, llm_first_token_ms=300, tts_first_audio_ms=120, end_to_end_ms=650),
        usage=Usage(llm_input_tokens=900, llm_output_tokens=30, stt_audio_ms=4_000, tts_characters=80),
        question_id="ds-004",
    )
    validate(schema("agent-event-batch"), {"events": [turn.wire()]})


def test_schema_rejects_what_the_api_rejects(schema):
    bad = TurnEvent(session_id="s", index=0, speaker="USER", text="x", started_at_ms=0).wire()
    bad["type"] = "shell"
    with pytest.raises(jsonschema.ValidationError):
        validate(schema("agent-event-batch"), {"events": [bad]})


def test_state_payload_is_valid(schema):
    state = InterviewState(next_turn_index=4, phase="main", started_at_epoch_ms=1_700_000_000_000)
    validate(schema("put-state-request"), {"state": state.wire()})


def test_retrieve_and_next_question_requests_are_valid(schema):
    validate(
        schema("retrieve-request"),
        {"sessionId": "s", "query": "kafka", "collection": "user_context", "k": 4, "turnIndex": 2},
    )
    validate(schema("next-question-request"), {"sessionId": "s", "topic": "conflict"})


def test_agent_parses_a_context_the_api_produces(schema):
    context = {
        "sessionId": "s",
        "role": "Backend Engineer",
        "company": None,
        "interviewType": "BEHAVIORAL",
        "track": "SOFTWARE",
        "pipeline": "CASCADE",
        "timeLimitSec": 900,
        "targetMainQuestions": 5,
        "resumeHighlights": [
            {
                "id": "c1",
                "text": "Built X",
                "score": 0.8,
                "source": {"collection": "user_context", "section": "Experience"},
            }
        ],
        "jobDescriptionHighlights": [],
        "weakAreas": ["impact"],
        "openingQuestions": [
            {"id": "bh-001", "text": "Tell me...", "topic": "conflict", "difficulty": "easy", "followUps": ["Why?"]}
        ],
        "state": None,
        "traceparent": None,
        "userHash": "abc123",
    }
    validate(schema("session-context"), context)
    parsed = SessionContext.model_validate(context)
    assert parsed.opening_questions[0].follow_ups == ["Why?"]
    assert parsed.user_hash == "abc123"


def test_dispatch_metadata_round_trip(schema):
    meta = {"sessionId": "s", "pipeline": "SPEECH_TO_SPEECH", "traceparent": None, "evalRunId": "run_1"}
    validate(schema("dispatch-metadata"), meta)
    assert DispatchMetadata.model_validate(meta).eval_run_id == "run_1"


def test_conduct_end_reason_is_accepted_by_the_api_schema(schema):
    event = SessionEndEvent(session_id="s", reason="conduct", detail="insult")
    validate(schema("agent-event-batch"), {"events": [event.wire()]})
