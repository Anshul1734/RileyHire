"""Buffered, ordered, at-least-once delivery of agent events to the API.

Events are queued in memory and sent in batches. If the API is unreachable the
batch is kept, spilled to a local JSONL file, and retried with backoff, so turns
and timings survive an API restart. Retries are safe because the API upserts
turns on (sessionId, index).
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path

import httpx

from .contracts import AgentEvent, CaptionEvent

log = logging.getLogger("interviewer.events")

PostFn = Callable[[list[dict]], Awaitable[dict]]

MAX_BATCH = 50
MAX_BUFFER = 5_000


class EventSender:
    def __init__(
        self,
        post: PostFn,
        spill_path: Path | None = None,
        *,
        flush_interval: float = 0.25,
        max_backoff: float = 10.0,
    ) -> None:
        self._post = post
        self._spill_path = spill_path
        self._flush_interval = flush_interval
        self._max_backoff = max_backoff
        self._pending: list[dict] = []
        self._wakeup = asyncio.Event()
        self._task: asyncio.Task | None = None
        self._closed = False
        self.sent = 0
        self.failures = 0
        self._load_spill()

    # -- producer side ----------------------------------------------------

    def emit(self, event: AgentEvent) -> None:
        if self._closed:
            return
        if len(self._pending) >= MAX_BUFFER and isinstance(event, CaptionEvent):
            return  # under pressure, live captions are the first thing to drop; turns never are
        self._pending.append(event.wire())
        if not isinstance(event, CaptionEvent):
            self._wakeup.set()

    @property
    def pending(self) -> int:
        return len(self._pending)

    # -- consumer side ----------------------------------------------------

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._run(), name="event-sender")

    async def _run(self) -> None:
        backoff = 0.5
        while not self._closed or self._pending:
            if not self._pending:
                self._wakeup.clear()
                with contextlib.suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(self._wakeup.wait(), timeout=self._flush_interval)
                continue
            ok = await self.flush_once()
            if ok:
                backoff = 0.5
            else:
                if self._closed:
                    break
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, self._max_backoff)

    async def flush_once(self) -> bool:
        """Sends one batch. Returns False when the API was unreachable (the batch is kept)."""
        batch = self._pending[:MAX_BATCH]
        if not batch:
            return True
        try:
            await self._post(batch)
        except httpx.HTTPStatusError as err:
            if 400 <= err.response.status_code < 500 and err.response.status_code not in (408, 429):
                # The API rejected the batch as invalid; retrying will not help. Log and drop it.
                log.error("event batch rejected (%s): %s", err.response.status_code, err.response.text[:300])
                del self._pending[: len(batch)]
                self._persist()
                return True
            self.failures += 1
            self._persist()
            return False
        except (httpx.TransportError, OSError) as err:
            self.failures += 1
            log.warning("API unreachable, buffering %d events: %s", len(self._pending), err)
            self._persist()
            return False
        del self._pending[: len(batch)]
        self.sent += len(batch)
        self._persist()
        return True

    async def aclose(self, timeout: float = 10.0) -> None:
        """Flushes what it can within the timeout; anything left stays in the spill file."""
        self._closed = True
        self._wakeup.set()
        if self._task:
            try:
                await asyncio.wait_for(self._task, timeout=timeout)
            except TimeoutError:
                self._task.cancel()
        self._persist()

    # -- spill file -------------------------------------------------------

    def _persist(self) -> None:
        if not self._spill_path:
            return
        durable = [e for e in self._pending if e.get("type") != "caption"]
        try:
            if durable:
                self._spill_path.parent.mkdir(parents=True, exist_ok=True)
                tmp = self._spill_path.with_suffix(".tmp")
                tmp.write_text("\n".join(json.dumps(e) for e in durable) + "\n", encoding="utf-8")
                tmp.replace(self._spill_path)
            elif self._spill_path.exists():
                self._spill_path.unlink()
        except OSError as err:
            log.warning("could not write event spill file: %s", err)

    def _load_spill(self) -> None:
        if not self._spill_path or not self._spill_path.exists():
            return
        try:
            lines = self._spill_path.read_text(encoding="utf-8").splitlines()
            self._pending.extend(json.loads(line) for line in lines if line.strip())
            log.info("recovered %d buffered events from %s", len(self._pending), self._spill_path)
        except (OSError, json.JSONDecodeError) as err:
            log.warning("ignoring unreadable spill file: %s", err)
