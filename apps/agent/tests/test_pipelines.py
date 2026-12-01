from livekit.plugins import openai

from interviewer.config import Settings
from interviewer.pipelines import build_llm


def test_openai_compatible_llm_points_at_the_configured_host():
    settings = Settings(
        llm_provider="openai_compatible",
        llm_model="llama-3.3-70b-versatile",
        llm_base_url="https://api.groq.com/openai/v1",
        llm_api_key="gsk_test",
    )
    model = build_llm(settings)
    assert isinstance(model, openai.LLM)
    assert model.model == "llama-3.3-70b-versatile"
    assert model.provider == "api.groq.com"


def test_openai_compatible_llm_works_without_a_key_for_local_servers():
    settings = Settings(
        llm_provider="openai_compatible",
        llm_model="llama3.1",
        llm_base_url="http://localhost:11434/v1",
        llm_api_key=None,
    )
    assert build_llm(settings).provider == "localhost:11434"


def test_opening_request_gets_a_placeholder_user_turn_without_touching_history():
    from livekit.agents import llm

    from interviewer.pipelines import OPENING_PLACEHOLDER, ensure_user_turn

    ctx = llm.ChatContext.empty()
    ctx.add_message(role="system", content="You are an interviewer.")
    sent = ensure_user_turn(ctx)
    assert [m.role for m in sent.items] == ["system", "user"]
    assert sent.items[-1].text_content == OPENING_PLACEHOLDER
    assert [m.role for m in ctx.items] == ["system"]  # the session's own history is unchanged

    ctx.add_message(role="user", content="Hi")
    assert ensure_user_turn(ctx) is ctx  # real conversations pass through as-is


def test_recent_history_keeps_instructions_and_never_starts_on_a_tool_result():
    from livekit.agents import llm

    from interviewer.pipelines import recent_history

    ctx = llm.ChatContext.empty()
    ctx.add_message(role="system", content="You are an interviewer.")
    for i in range(10):
        ctx.add_message(role="user", content=f"answer {i}")
        ctx.items.append(llm.FunctionCall(call_id=f"c{i}", name="next_question", arguments="{}"))
        ctx.items.append(llm.FunctionCallOutput(call_id=f"c{i}", name="next_question", output="q", is_error=False))
        ctx.add_message(role="assistant", content=f"question {i}")

    sent = recent_history(ctx, 6)
    assert sent.items[0].role == "system"
    assert sent.items[1].type not in ("function_call", "function_call_output")
    assert len(sent.items) <= 7
    assert len(ctx.items) == 41  # the session's history is untouched
    assert recent_history(ctx, 0) is ctx


def test_compact_budget_shrinks_the_prompt():
    from interviewer.contracts import SessionContext
    from interviewer.prompts import build_instructions

    chunk = {"text": "Built a Kafka pipeline. " * 40, "score": 0.8, "source": {"collection": "user_context"}}
    ctx = SessionContext.model_validate(
        {
            "sessionId": "s",
            "role": "Backend Engineer",
            "company": None,
            "interviewType": "BEHAVIORAL",
            "track": "SOFTWARE",
            "pipeline": "CASCADE",
            "timeLimitSec": 300,
            "targetMainQuestions": 3,
            "resumeHighlights": [{**chunk, "id": f"r{i}"} for i in range(5)],
            "jobDescriptionHighlights": [{**chunk, "id": f"j{i}"} for i in range(3)],
            "weakAreas": [],
            "openingQuestions": [],
            "state": None,
            "traceparent": None,
            "userHash": "u",
        }
    )
    full = build_instructions(ctx)
    compact = build_instructions(ctx, budget="compact")
    assert len(compact) < len(full) - 3000
    assert build_instructions(ctx, budget="unknown") == full


def test_warm_components_are_reused_by_the_session(monkeypatch):
    from interviewer.pipelines import WarmComponents

    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key")
    settings = Settings(llm_provider="openai_compatible", llm_model="qwen/qwen3.8-27b", llm_api_key="gsk_test")
    warm = WarmComponents(settings, "CASCADE")  # warming fails quietly outside a job; that is fine
    assert warm.tts is not None and warm.llm is not None

    s2s = WarmComponents(settings, "SPEECH_TO_SPEECH")
    assert s2s.tts is None and s2s.llm is None
