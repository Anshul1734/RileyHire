import asyncio

import httpx
import pytest

from interviewer.contracts import CaptionEvent, SessionEndEvent, TurnEvent
from interviewer.event_sender import EventSender


def turn(i: int) -> TurnEvent:
    return TurnEvent(session_id="s", index=i, speaker="USER", text=f"t{i}", started_at_ms=i * 1000)


class FakeApi:
    def __init__(self) -> None:
        self.batches: list[list[dict]] = []
        self.down = False
        self.reject = False

    async def post(self, events: list[dict]) -> dict:
        if self.down:
            raise httpx.ConnectError("connection refused")
        if self.reject:
            req = httpx.Request("POST", "http://api/internal/events")
            raise httpx.HTTPStatusError("bad", request=req, response=httpx.Response(400, request=req, text="bad"))
        self.batches.append(events)
        return {"accepted": len(events), "duplicates": 0, "rejected": 0}


async def test_events_are_sent_in_order():
    api = FakeApi()
    sender = EventSender(api.post, flush_interval=0.01)
    sender.start()
    for i in range(3):
        sender.emit(turn(i))
    sender.emit(SessionEndEvent(session_id="s", reason="completed"))
    await sender.aclose()
    sent = [e for b in api.batches for e in b]
    assert [e.get("index") for e in sent] == [0, 1, 2, None]
    assert sent[-1]["type"] == "session_end"


async def test_buffers_while_api_is_down_and_spills_to_disk(tmp_path):
    api = FakeApi()
    api.down = True
    spill = tmp_path / "sess.jsonl"
    sender = EventSender(api.post, spill_path=spill)
    sender.emit(turn(0))
    sender.emit(CaptionEvent(session_id="s", speaker="USER", text="hi", final=False))
    sender.emit(turn(1))
    assert await sender.flush_once() is False
    assert sender.pending == 3
    # Captions are ephemeral; only durable events are written to disk.
    assert len(spill.read_text().splitlines()) == 2

    # A new process (e.g. a restarted worker) recovers the spilled events.
    api.down = False
    recovered = EventSender(api.post, spill_path=spill)
    assert recovered.pending == 2
    assert await recovered.flush_once() is True
    assert [e["index"] for e in api.batches[0]] == [0, 1]
    assert not spill.exists()


async def test_invalid_batches_are_dropped_not_retried_forever():
    api = FakeApi()
    api.reject = True
    sender = EventSender(api.post)
    sender.emit(turn(0))
    assert await sender.flush_once() is True
    assert sender.pending == 0


async def test_retries_with_backoff_until_api_recovers():
    api = FakeApi()
    api.down = True
    sender = EventSender(api.post, flush_interval=0.01, max_backoff=0.05)
    sender.start()
    sender.emit(turn(0))
    await asyncio.sleep(0.2)
    assert sender.failures >= 1 and not api.batches
    api.down = False
    await sender.aclose(timeout=2)
    assert api.batches and api.batches[0][0]["index"] == 0


@pytest.mark.parametrize("n", [120])
async def test_large_backlogs_are_sent_in_bounded_batches(n):
    api = FakeApi()
    sender = EventSender(api.post)
    for i in range(n):
        sender.emit(turn(i))
    while sender.pending:
        await sender.flush_once()
    assert max(len(b) for b in api.batches) <= 50
    assert sum(len(b) for b in api.batches) == n
