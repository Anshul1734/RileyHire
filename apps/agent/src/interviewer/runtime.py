"""Per-session runtime: wires the LiveKit AgentSession to the API.

Responsibilities:
- turn the session's conversation items into indexed turn events with stage timings;
- relay live captions and agent state;
- pace the interview (wrap-up instruction, hard stop on the time limit);
- recover from provider failures, and abandon the session after repeated ones;
- persist resumable state through the API (which keeps it in Redis).
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time

from livekit.agents import (
    AgentSession,
    AgentStateChangedEvent,
    ChatMessage,
    CloseEvent,
    CloseReason,
    ConversationItemAddedEvent,
    ErrorEvent,
    JobContext,
    MetricsCollectedEvent,
    UserInputTranscribedEvent,
    metrics,
    vad,
)

from .agent import InterviewerAgent
from .api_client import ApiClient, SessionGoneError
from .config import Settings
from .contracts import (
    AgentStateEvent,
    CaptionEvent,
    EndReason,
    InterviewQuestion,
    InterviewState,
    NextQuestionResponse,
    SessionContext,
    SessionEndEvent,
)
from .event_sender import EventSender
from .pacing import Pacer
from .pipelines import WarmComponents, build_session
from .prompts import CONDUCT_END_LINE, RECOVERY_LINE, TIME_UP_LINE, WRAP_UP_INSTRUCTION, build_instructions
from .turn_tracker import TurnTracker

log = logging.getLogger("interviewer.runtime")

CAPTION_INTERVAL_S = 0.15


class InterviewRuntime:
    def __init__(
        self,
        job: JobContext,
        settings: Settings,
        api: ApiClient,
        context: SessionContext,
        vad_model: vad.VAD,
        *,
        job_started: float | None = None,
        context_ms: float | None = None,
        warm: WarmComponents | None = None,
    ) -> None:
        self._warm = warm
        self.job = job
        # Startup timing for the opening line: the first thing a candidate experiences.
        self._job_started = job_started if job_started is not None else time.perf_counter()
        self._context_ms = context_ms
        self._opening: dict[str, int] = {}
        self.settings = settings
        self.api = api
        self.context = context
        self.session_id = context.session_id
        self._vad = vad_model

        state = context.state or InterviewState()
        self.resuming = state.next_turn_index > 0
        if state.started_at_epoch_ms is None:
            state.started_at_epoch_ms = int(time.time() * 1000)
        self.state = state

        self.tracker = TurnTracker(
            session_id=self.session_id,
            next_index=state.next_turn_index,
            session_epoch_s=state.started_at_epoch_ms / 1000,
            pipeline=context.pipeline,
        )
        self.pacer = Pacer(
            time_limit_sec=context.time_limit_sec,
            target_main_questions=context.target_main_questions,
            started_at_epoch_s=state.started_at_epoch_ms / 1000,
            wrap_up_seconds=settings.wrap_up_seconds,
            main_questions_asked=state.main_questions_asked,
            phase=state.phase if self.resuming else "opening",
        )
        self.events = EventSender(api.post_events, spill_path=settings.spill_dir / f"{self.session_id}.jsonl")
        self.failures = state.consecutive_failures
        self.topics: list[str] = list(state.topics_covered)

        self._first_question: InterviewQuestion | None = (
            context.opening_questions[0] if context.opening_questions and not self.resuming else None
        )
        self._prefetch: asyncio.Task[NextQuestionResponse] | None = None
        self._ended = False
        self._conduct_ending = False
        self._last_caption_at = 0.0
        self._save_task: asyncio.Task | None = None
        self._pace_task: asyncio.Task | None = None
        self._tasks: set[asyncio.Task] = set()
        self._instructions = build_instructions(context, resuming=self.resuming, budget=self.settings.prompt_budget)
        self.session: AgentSession | None = None
        self.agent: InterviewerAgent | None = None

    # ------------------------------------------------------------------ run

    async def run(self) -> None:
        self.events.start()
        self.session = build_session(self.settings, self.context.pipeline, self._vad, self._warm)
        self.agent = InterviewerAgent(self, self._instructions, resuming=self.resuming)
        self._wire(self.session)
        self.job.add_shutdown_callback(self.aclose)
        await self.session.start(agent=self.agent, room=self.job.room, record=False)
        self._pace_task = asyncio.create_task(self._pace_loop(), name="pacer")
        self.save_state_soon()
        log.info(
            "interview started (pipeline=%s, resuming=%s) after %d ms (context %s ms)",
            self.context.pipeline,
            self.resuming,
            self._since_job_ms(),
            round(self._context_ms) if self._context_ms is not None else "?",
        )

    def _since_job_ms(self) -> int:
        return round((time.perf_counter() - self._job_started) * 1000)

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    # --------------------------------------------------------------- events

    def _wire(self, session: AgentSession) -> None:
        session.on("conversation_item_added", self._on_item)
        session.on("user_input_transcribed", self._on_transcript)
        session.on("agent_state_changed", self._on_agent_state)
        session.on("metrics_collected", self._on_metrics)
        session.on("error", self._on_error)
        session.on("close", self._on_close)

    def _on_item(self, ev: ConversationItemAddedEvent) -> None:
        item = ev.item
        if not isinstance(item, ChatMessage):
            return
        text = item.text_content or ""
        item_metrics = dict(item.metrics or {})
        if item.role == "user":
            event = self.tracker.on_user_message(text, item_metrics, item.created_at)
            if event and self._first_question and self.pacer.phase == "opening":
                # The candidate has introduced themselves; the next reply asks the pre-selected first question.
                self.on_main_question(self._first_question, 1)
                self._first_question = None
        elif item.role == "assistant":
            event = self.tracker.on_assistant_message(text, item_metrics, item.interrupted, item.created_at)
            if event:
                self.failures = 0
        else:
            return
        if event is None:
            return
        self.events.emit(event)
        log.info(
            "turn %s %s (e2e=%s ms)",
            event.index,
            event.speaker,
            event.metrics.end_to_end_ms if event.metrics else None,
            extra={"turn_index": event.index},
        )
        self.save_state_soon()

    def _on_transcript(self, ev: UserInputTranscribedEvent) -> None:
        now = time.monotonic()
        if not ev.is_final and now - self._last_caption_at < CAPTION_INTERVAL_S:
            return  # throttle interim captions
        self._last_caption_at = now
        self.events.emit(
            CaptionEvent(session_id=self.session_id, speaker="USER", text=ev.transcript, final=ev.is_final)
        )

    def _on_agent_state(self, ev: AgentStateChangedEvent) -> None:
        if ev.new_state == "speaking" and "first_audio" not in self._opening:
            self._opening["first_audio"] = self._since_job_ms()
            log.info(
                "opening line: first audio %d ms after the job started (LLM first token %s ms, TTS first byte %s ms)",
                self._opening["first_audio"],
                self._opening.get("llm_ttft", "?"),
                self._opening.get("tts_ttfb", "?"),
            )
        state = "listening" if ev.new_state == "idle" else ev.new_state
        self.events.emit(AgentStateEvent(session_id=self.session_id, state=state))

    def _on_metrics(self, ev: MetricsCollectedEvent) -> None:
        m = ev.metrics
        if isinstance(m, metrics.LLMMetrics):
            self._opening.setdefault("llm_ttft", round(m.ttft * 1000))
            self.tracker.add_llm_usage(m.prompt_tokens, m.completion_tokens)
        elif isinstance(m, metrics.STTMetrics):
            self.tracker.add_stt_audio(m.audio_duration)
        elif isinstance(m, metrics.TTSMetrics):
            self._opening.setdefault("tts_ttfb", round(m.ttfb * 1000))
            self.tracker.add_tts_characters(m.characters_count)
        elif isinstance(m, metrics.RealtimeModelMetrics):
            if m.ttft >= 0:
                self.tracker.set_realtime_ttft(m.ttft)
            self.tracker.add_llm_usage(m.input_tokens, m.output_tokens)

    def _on_error(self, ev: ErrorEvent) -> None:
        recoverable = getattr(ev.error, "recoverable", True)
        log.warning("pipeline error from %s (recoverable=%s): %s", type(ev.source).__name__, recoverable, ev.error)
        if recoverable:
            return
        self.failures += 1
        if self.failures >= self.settings.max_consecutive_failures:
            self.request_end("error", detail=f"{self.failures} consecutive provider failures")
            return
        # A short recovery line, then keep going.
        if self.session is not None:
            with contextlib.suppress(Exception):
                self.session.say(RECOVERY_LINE)
        self.save_state_soon()

    def _on_close(self, ev: CloseEvent) -> None:
        if not self._ended:
            if ev.reason == CloseReason.ERROR:
                self.request_end("error", detail=str(ev.error)[:200] if ev.error else "session error", shutdown=False)
            elif ev.reason == CloseReason.PARTICIPANT_DISCONNECTED:
                self.request_end("user_left", shutdown=False)
            # JOB_SHUTDOWN: the worker is restarting or the API closed the room. Send nothing, so a
            # restarted worker can resume from the saved state if the room is still open.
        self._spawn(self.aclose())

    # --------------------------------------------------------------- pacing

    async def _pace_loop(self) -> None:
        wrapped = False
        while not self._ended:
            await asyncio.sleep(2)
            if not wrapped and self.pacer.should_wrap_up() and self.agent is not None:
                wrapped = True
                self.pacer.begin_closing()
                await self.agent.update_instructions(f"{self._instructions}\n\n{WRAP_UP_INSTRUCTION}")
                self.save_state_soon()
            if self.pacer.time_up() and self.session is not None:
                log.info("time limit reached")
                with contextlib.suppress(Exception):
                    await self.session.interrupt()
                with contextlib.suppress(Exception):
                    handle = self.session.say(TIME_UP_LINE, allow_interruptions=False)
                    await asyncio.wait_for(handle.wait_for_playout(), timeout=15)
                self.request_end("time_limit")
                return

    def on_main_question(self, question: InterviewQuestion, total_asked: int) -> None:
        self.tracker.set_question(question.id)
        self.pacer.on_main_question(total_asked)
        if question.topic not in self.topics:
            self.topics.append(question.topic)
        self.save_state_soon()
        if not self.pacer.enough_questions():
            self._start_prefetch()

    # ------------------------------------------------------------- questions

    def _start_prefetch(self) -> None:
        """The next question does not depend on the current answer, so fetch it while the candidate talks."""
        if self._prefetch is None:
            self._prefetch = asyncio.create_task(self.api.next_question(self.session_id, None, None))

    async def next_question(self, topic: str | None) -> NextQuestionResponse:
        if topic is None and self._prefetch is not None:
            task, self._prefetch = self._prefetch, None
            with contextlib.suppress(Exception):
                return await task
        return await self.api.next_question(self.session_id, topic, self.tracker.pending_index)

    # ----------------------------------------------------------------- state

    def save_state_soon(self) -> None:
        if self._save_task is None or self._save_task.done():
            self._save_task = asyncio.create_task(self._save_state())

    async def _save_state(self) -> None:
        await asyncio.sleep(0.2)  # coalesce bursts
        state = InterviewState(
            next_turn_index=self.tracker.next_index,
            phase=self.pacer.phase,
            asked_question_ids=[],
            main_questions_asked=self.pacer.main_questions_asked,
            topics_covered=self.topics[:100],
            started_at_epoch_ms=self.state.started_at_epoch_ms,
            consecutive_failures=min(self.failures, 100),
        )
        try:
            await self.api.put_state(self.session_id, state)
        except SessionGoneError:
            pass
        except Exception as err:  # state is best effort; the event stream is the source of truth
            log.debug("state save failed: %s", err)

    # ------------------------------------------------------------------ end

    def end_for_conduct(self, category: str) -> None:
        """Ends the interview because of the candidate's conduct: a fixed closing line, then leave."""
        if self._ended or self._conduct_ending:
            return
        self._conduct_ending = True
        log.warning("ending interview for candidate conduct (%s)", category)
        self._spawn(self._close_for_conduct(category))

    async def _close_for_conduct(self, category: str) -> None:
        if self.session is not None:
            with contextlib.suppress(Exception):
                await self.session.interrupt()
            with contextlib.suppress(Exception):
                handle = self.session.say(CONDUCT_END_LINE, allow_interruptions=False)
                await asyncio.wait_for(handle.wait_for_playout(), timeout=15)
        self.request_end("conduct", detail=category)

    def request_end(self, reason: EndReason, *, detail: str | None = None, shutdown: bool = True) -> None:
        if self._ended:
            return
        self._ended = True
        self.pacer.end()
        self.events.emit(SessionEndEvent(session_id=self.session_id, reason=reason, detail=detail))
        log.info("interview ended: %s", reason)
        if shutdown:
            self._spawn(self._shutdown())

    async def _shutdown(self) -> None:
        await self.events.aclose()
        if self.session is not None:
            with contextlib.suppress(Exception):
                self.session.shutdown(drain=True)
        self.job.shutdown(reason="interview ended")

    async def aclose(self) -> None:
        if self._pace_task:
            self._pace_task.cancel()
        if self._prefetch:
            self._prefetch.cancel()
        await self.events.aclose()
        with contextlib.suppress(Exception):
            await self.api.aclose()
