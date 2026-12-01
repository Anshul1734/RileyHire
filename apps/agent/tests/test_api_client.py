import httpx
import pytest
import respx

from interviewer.api_client import ApiClient, SessionGoneError
from interviewer.config import Settings


@pytest.fixture
def settings() -> Settings:
    return Settings(api_url="http://api.test", service_token="t" * 32, retrieval_timeout_s=0.2)


@respx.mock
async def test_sends_service_token_and_parses_retrieval(settings):
    route = respx.post("http://api.test/internal/retrieve").mock(
        return_value=httpx.Response(
            200,
            json={
                "chunks": [
                    {"id": "c1", "text": "Kafka consumer", "score": 0.8, "source": {"collection": "user_context"}}
                ],
                "mode": "dense",
                "latencyMs": 12,
                "timedOut": False,
            },
        )
    )
    api = ApiClient(settings)
    res = await api.retrieve("s1", "kafka", "user_context", turn_index=3)
    assert res.chunks[0].text == "Kafka consumer"
    req = route.calls.last.request
    assert req.headers["authorization"] == f"Bearer {'t' * 32}"
    body = httpx.Request("POST", "/", content=req.content).read()
    assert b'"turnIndex":3' in body
    await api.aclose()


@respx.mock
async def test_ended_sessions_raise_session_gone(settings):
    respx.get("http://api.test/internal/sessions/s1/context").mock(return_value=httpx.Response(409, text="ENDING"))
    api = ApiClient(settings)
    with pytest.raises(SessionGoneError):
        await api.get_context("s1")
    await api.aclose()


@respx.mock
async def test_retrieval_timeout_raises_so_the_tool_can_continue_without_context(settings):
    respx.post("http://api.test/internal/retrieve").mock(side_effect=httpx.ReadTimeout("slow"))
    api = ApiClient(settings)
    with pytest.raises(httpx.TimeoutException):
        await api.retrieve("s1", "x", "user_context", turn_index=None)
    await api.aclose()
