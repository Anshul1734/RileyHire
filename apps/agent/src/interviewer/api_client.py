"""HTTP client for the API's /internal/* routes.

The agent reaches data only through these calls, authenticated with the service
token. Every request carries a W3C traceparent so the API's spans join the
session's trace.
"""

from __future__ import annotations

import logging

import httpx
from opentelemetry import propagate

from .config import Settings
from .contracts import (
    Collection,
    InterviewState,
    NextQuestionResponse,
    RetrieveResponse,
    SessionContext,
)

log = logging.getLogger("interviewer.api")


class SessionGoneError(Exception):
    """The session does not exist or already ended; the agent should leave."""


class ApiClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._settings = settings
        self._client = httpx.AsyncClient(
            base_url=settings.api_url.rstrip("/"),
            headers={"authorization": f"Bearer {settings.service_token}"},
            timeout=settings.api_timeout_s,
            transport=transport,
        )

    @staticmethod
    def _trace_headers() -> dict[str, str]:
        headers: dict[str, str] = {}
        propagate.inject(headers)
        return headers

    async def _request(self, method: str, path: str, *, json: dict | None = None, timeout: float | None = None):
        res = await self._client.request(
            method,
            path,
            json=json,
            headers=self._trace_headers(),
            timeout=timeout if timeout is not None else httpx.USE_CLIENT_DEFAULT,
        )
        if res.status_code in (404, 409):
            raise SessionGoneError(res.text)
        res.raise_for_status()
        return res.json()

    async def get_context(self, session_id: str) -> SessionContext:
        return SessionContext.model_validate(await self._request("GET", f"/internal/sessions/{session_id}/context"))

    async def put_state(self, session_id: str, state: InterviewState) -> None:
        await self._request("PUT", f"/internal/sessions/{session_id}/state", json={"state": state.wire()})

    async def retrieve(
        self,
        session_id: str,
        query: str,
        collection: Collection,
        *,
        turn_index: int | None,
        k: int = 4,
    ) -> RetrieveResponse:
        body: dict = {"sessionId": session_id, "query": query[:1000], "collection": collection, "k": k}
        if turn_index is not None:
            body["turnIndex"] = turn_index
        data = await self._request("POST", "/internal/retrieve", json=body, timeout=self._settings.retrieval_timeout_s)
        return RetrieveResponse.model_validate(data)

    async def next_question(self, session_id: str, topic: str | None, turn_index: int | None) -> NextQuestionResponse:
        body: dict = {"sessionId": session_id}
        if topic:
            body["topic"] = topic[:200]
        if turn_index is not None:
            body["turnIndex"] = turn_index
        return NextQuestionResponse.model_validate(await self._request("POST", "/internal/next-question", json=body))

    async def post_events(self, events: list[dict]) -> dict:
        res = await self._client.post("/internal/events", json={"events": events}, headers=self._trace_headers())
        res.raise_for_status()
        return res.json()

    async def aclose(self) -> None:
        await self._client.aclose()
