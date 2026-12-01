"""Replay harness: scripted spoken interviews through the same LiveKit path real users take.

    python -m vic_eval.replay --pipelines CASCADE,SPEECH_TO_SPEECH --repeats 3 \
        --label "baseline" --setup "laptop, home Wi-Fi, hosted providers"

For every scenario x pipeline x repetition the harness creates a session as the
eval user (tagged with an EvalRun), joins the LiveKit room as the candidate,
streams synthesized answers in real time, and watches the agent's published
state (lk.agent.state) to measure what only the client can see:

  - barge-in: how long the agent keeps talking after a scripted interruption starts;
  - premature cut-offs: the agent starts replying during a scripted mid-answer pause;
  - late responses: the agent takes longer than --late-ms to start replying.

Stage latencies come from the agent's own per-turn events (stored as
TurnMetric rows), so `vic_eval.report` reads them from the API afterwards.
Agent-side settings (STT provider, endpointing delays) are environment
variables on the agent worker: restart it with new settings and use --label to
name the configuration.
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import logging
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

from livekit import rtc

from .api import Api
from .scenarios import Scenario, load
from .synthesize import Synthesizer

ROOT = Path(__file__).resolve().parents[2]
AGENT_STATE = "lk.agent.state"
FRAME_MS = 20
log = logging.getLogger("replay")


class AgentWatcher:
    """Tracks the agent participant's published state with timestamps."""

    def __init__(self, room: rtc.Room) -> None:
        self.state = "initializing"
        self.history: list[tuple[float, str]] = []
        self._changed = asyncio.Event()
        room.on("participant_attributes_changed", self._on_attrs)
        room.on("participant_connected", self._on_join)
        for p in room.remote_participants.values():
            self._on_join(p)

    def _set(self, state: str) -> None:
        if state != self.state:
            self.state = state
            self.history.append((time.monotonic(), state))
            self._changed.set()

    def _on_join(self, p: rtc.RemoteParticipant) -> None:
        if p.kind == rtc.ParticipantKind.PARTICIPANT_KIND_AGENT and AGENT_STATE in p.attributes:
            self._set(p.attributes[AGENT_STATE])

    def _on_attrs(self, changed: dict, p: rtc.Participant) -> None:
        if AGENT_STATE in changed:
            self._set(changed[AGENT_STATE])

    async def wait_for(self, states: set[str], timeout: float) -> float | None:
        deadline = time.monotonic() + timeout
        while self.state not in states:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            self._changed.clear()
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._changed.wait(), remaining)
        return time.monotonic()

    def entered_since(self, t0: float, states: set[str]) -> bool:
        return any(t >= t0 and s in states for t, s in self.history)

    async def wait_quiet(self, timeout: float = 90) -> None:
        """Waits until the agent has finished replying and is listening again."""
        await self.wait_for({"listening"}, timeout)
        await asyncio.sleep(0.3)


class Mic:
    """Publishes a microphone track and streams PCM in real time; silence between utterances."""

    def __init__(self, sample_rate: int) -> None:
        self.rate = sample_rate
        self.source = rtc.AudioSource(sample_rate, 1)
        self.track = rtc.LocalAudioTrack.create_audio_track("candidate-mic", self.source)
        self._samples = sample_rate * FRAME_MS // 1000
        self._queue: asyncio.Queue[tuple[bytes, asyncio.Future]] = asyncio.Queue()
        self._task: asyncio.Task | None = None

    async def publish(self, room: rtc.Room) -> None:
        opts = rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        await room.local_participant.publish_track(self.track, opts)
        self._task = asyncio.create_task(self._pump())

    def play(self, pcm: bytes) -> asyncio.Future:
        fut = asyncio.get_running_loop().create_future()
        self._queue.put_nowait((pcm, fut))
        return fut

    async def _pump(self) -> None:
        frame_bytes = self._samples * 2
        silence = bytes(frame_bytes)
        start = time.monotonic()
        sent = 0
        current: tuple[bytes, asyncio.Future] | None = None
        offset = 0
        while True:
            if current is None and not self._queue.empty():
                current, offset = self._queue.get_nowait(), 0
            if current is not None:
                chunk = current[0][offset : offset + frame_bytes]
                offset += frame_bytes
                if len(chunk) < frame_bytes:
                    chunk += bytes(frame_bytes - len(chunk))
                    current[1].set_result(time.monotonic())
                    current = None
            else:
                chunk = silence
            await self.source.capture_frame(rtc.AudioFrame(chunk, self.rate, 1, self._samples))
            sent += 1
            # Pace in wall-clock time so the agent hears speech at its natural speed.
            await asyncio.sleep(max(0.0, start + sent * FRAME_MS / 1000 - time.monotonic()))

    async def aclose(self) -> None:
        if self._task:
            self._task.cancel()


@dataclass
class RunLog:
    scenario: str
    pipeline: str
    repetition: int
    session_id: str = ""
    response_ms: list[float] = field(default_factory=list)
    late: int = 0
    premature: int = 0
    pauses: int = 0
    barge_in_stop_ms: list[float | None] = field(default_factory=list)
    answers: int = 0
    reference_text: str = ""
    final_status: str = ""
    error: str | None = None


async def run_scenario(api: Api, synth: Synthesizer, sc: Scenario, pipeline: str, rep: int, run_id: str, late_ms: float) -> RunLog:
    rl = RunLog(scenario=sc.id, pipeline=pipeline, repetition=rep, reference_text=sc.reference_text)
    target = await api.ensure_target(sc.role, sc.track, sc.interview_type)
    created = await api.request(
        "POST",
        "/sessions",
        json={"targetId": target["id"], "pipeline": pipeline, "timeLimitMin": sc.time_limit_min, "evalRunId": run_id},
    )
    rl.session_id = created["session"]["id"]
    lk = created["livekit"]

    # Synthesize everything up front so TTS time never leaks into the measurements.
    audio: list[list[tuple[bytes, int]]] = []
    rate = None
    for i, step in enumerate(sc.steps):
        segs = []
        for j, (text, silence_ms) in enumerate(step.segments()):
            pcm, sr = await synth.pcm(text, key=f"{sc.id}-{i}-{j}")
            rate = rate or sr
            segs.append((pcm, silence_ms))
        audio.append(segs)

    room = rtc.Room()
    watcher = AgentWatcher(room)
    mic = Mic(rate or 24_000)
    try:
        await room.connect(lk["url"], lk["token"])
        await mic.publish(room)
        if await watcher.wait_for({"speaking"}, 45) is None:
            raise TimeoutError("agent never spoke")
        await watcher.wait_quiet()

        for step, segs in zip(sc.steps, audio, strict=True):
            if step.kind == "interrupt":
                if await watcher.wait_for({"speaking"}, 30) is None:
                    rl.barge_in_stop_ms.append(None)
                    continue
                await asyncio.sleep(step.after_agent_speech_ms / 1000)
                started = time.monotonic()
                done = mic.play(b"".join(p for p, _ in segs))
                stopped = await watcher.wait_for({"listening", "thinking"}, 8)
                rl.barge_in_stop_ms.append(None if stopped is None else round((stopped - started) * 1000))
                ended = await done
            else:
                rl.answers += 1
                ended = time.monotonic()
                for pcm, silence_ms in segs:
                    ended = await mic.play(pcm)
                    if silence_ms:
                        rl.pauses += 1
                        t0 = time.monotonic()
                        await asyncio.sleep(silence_ms / 1000)
                        if watcher.entered_since(t0, {"thinking", "speaking"}):
                            rl.premature += 1
            spoke = await watcher.wait_for({"speaking"}, 30)
            if spoke is not None:
                ms = (spoke - ended) * 1000
                rl.response_ms.append(round(ms))
                if ms > late_ms:
                    rl.late += 1
            await watcher.wait_quiet()

        # Give the interviewer the chance to close and call end_interview, then end it ourselves.
        detail = None
        with contextlib.suppress(TimeoutError):
            detail = await api.wait_for_status(rl.session_id, {"ENDING", "COMPLETED", "ABANDONED"}, timeout=40)
        if detail is None:
            await api.request("POST", f"/sessions/{rl.session_id}/end")
    except Exception as err:  # keep going with other scenarios; the error is reported
        rl.error = f"{type(err).__name__}: {err}"
        log.warning("scenario %s failed: %s", sc.id, rl.error)
        with contextlib.suppress(Exception):
            await api.request("POST", f"/sessions/{rl.session_id}/end")
    finally:
        await mic.aclose()
        await room.disconnect()

    with contextlib.suppress(Exception):
        final = await api.wait_for_status(rl.session_id, {"COMPLETED", "ABANDONED"}, timeout=180)
        rl.final_status = final["status"]
    return rl


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pipelines", default="CASCADE")
    parser.add_argument("--scenarios", default="", help="Comma-separated ids (default: all)")
    parser.add_argument("--repeats", type=int, default=3, help="Runs per scenario; latency varies run to run")
    parser.add_argument("--label", default="replay")
    parser.add_argument("--setup", default="unspecified", help="Hardware, network and providers; reported with results")
    parser.add_argument("--late-ms", type=float, default=2500)
    parser.add_argument("--tts-provider", choices=["openai", "deepgram"], default=None)
    parser.add_argument("--audio-dir", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=ROOT / "eval/results")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    scenarios = load()
    if args.scenarios:
        wanted = set(args.scenarios.split(","))
        scenarios = [s for s in scenarios if s.id in wanted]
    synth = Synthesizer(args.tts_provider, audio_dir=args.audio_dir)
    args.out.mkdir(parents=True, exist_ok=True)

    async with Api() as api:
        await api.login()
        await api.ensure_documents(
            {"RESUME": ROOT / "data/samples/resume.md", "NOTES": ROOT / "data/samples/project_notes.md"}
        )
        runs = {}
        for pipeline in args.pipelines.split(","):
            config = {"scenarios": [s.id for s in scenarios], "repeats": args.repeats, "setup": args.setup, "lateMs": args.late_ms}
            run = await api.create_run("PIPELINE", f"{args.label} ({pipeline.lower()})", config, pipeline=pipeline)
            runs[pipeline] = run
            log_path = args.out / f"replay-{run['id']}.jsonl"
            with log_path.open("w", encoding="utf-8") as f:
                for rep in range(args.repeats):
                    for sc in scenarios:
                        log.info("run %s %s rep %d", pipeline, sc.id, rep + 1)
                        rl = await run_scenario(api, synth, sc, pipeline, rep, run["id"], args.late_ms)
                        f.write(json.dumps(asdict(rl)) + "\n")
                        f.flush()
            log.info("wrote %s", log_path)
        manifest = {"label": args.label, "setup": args.setup, "runs": {p: r["id"] for p, r in runs.items()}}
        (args.out / "replay-latest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        print(json.dumps(manifest, indent=2))
        print("Next: python -m vic_eval.report")


if __name__ == "__main__":
    asyncio.run(main())
