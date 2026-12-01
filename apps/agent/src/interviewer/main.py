"""Agent worker entrypoint.

    python -m interviewer.main download-files   # fetch VAD / turn-detector model weights once
    python -m interviewer.main dev              # development worker with hot reload
    python -m interviewer.main start            # production worker

The API dispatches this agent (by LIVEKIT_AGENT_NAME) when a browser joins an
interview room; the dispatch metadata names the session and pipeline.
"""

from __future__ import annotations

import contextlib
import logging
import time

from livekit.agents import AgentServer, JobContext, JobProcess, cli
from livekit.plugins import silero
from opentelemetry import trace

from .api_client import ApiClient, SessionGoneError
from .config import Settings
from .contracts import DispatchMetadata, SessionEndEvent
from .pipelines import WarmComponents
from .runtime import InterviewRuntime
from .telemetry import attach_parent, bind_session, setup_tracing, tracer

log = logging.getLogger("interviewer")

settings = Settings()


def prewarm(proc: JobProcess) -> None:
    """Loads the VAD once per process so jobs start without waiting on model load."""
    proc.userdata["vad"] = silero.VAD.load()


server = (
    AgentServer(setup_fnc=prewarm, num_idle_processes=settings.idle_processes)
    if settings.idle_processes is not None
    else AgentServer(setup_fnc=prewarm)
)


@server.rtc_session(agent_name=settings.agent_name)
async def entrypoint(ctx: JobContext) -> None:
    job_started = time.perf_counter()
    settings.validate()
    setup_tracing(settings.otel_endpoint)
    meta = DispatchMetadata.model_validate_json(ctx.job.metadata or "{}")
    # Open the voice and LLM connections now, while the context loads and the room connects.
    warm = WarmComponents(settings, meta.pipeline)
    attach_parent(meta.traceparent)
    bind_session(meta.session_id, None)

    # One span for the whole interview; it ends when the job shuts down, not when this function returns.
    span = tracer.start_span("interview.session", attributes={"session.id": meta.session_id, "pipeline": meta.pipeline})

    async def end_span() -> None:
        span.end()

    ctx.add_shutdown_callback(end_span)
    with trace.use_span(span, end_on_exit=False):
        api = ApiClient(settings)
        try:
            context = await api.get_context(meta.session_id)
        except SessionGoneError:
            log.info("session already ended; leaving")
            await api.aclose()
            return
        bind_session(context.session_id, context.user_hash)
        context_ms = (time.perf_counter() - job_started) * 1000

        await ctx.connect()
        try:
            runtime = InterviewRuntime(
                ctx,
                settings,
                api,
                context,
                ctx.proc.userdata["vad"],
                job_started=job_started,
                context_ms=context_ms,
                warm=warm,
            )
            await runtime.run()
        except Exception as err:
            # A pipeline that cannot start (missing provider key, bad model name) must not leave the
            # session hanging: report it so the API marks it ABANDONED and the browser shows why.
            log.exception("interview failed to start")
            with contextlib.suppress(Exception):
                end = SessionEndEvent(session_id=meta.session_id, reason="error", detail=f"startup: {err}"[:200])
                await api.post_events([end.wire()])
            await api.aclose()
            ctx.shutdown(reason="startup failure")


def run() -> None:
    cli.run_app(server)


if __name__ == "__main__":
    run()
