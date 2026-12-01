"""Structured logs and OpenTelemetry tracing for the agent.

Each job runs in its own process, so session-scoped fields (session id, hashed
user id) are stored once and stamped on every log record; per-turn lines add
the turn index. Traces continue the API's session trace via the traceparent in
the dispatch metadata.
"""

from __future__ import annotations

import logging
from contextvars import ContextVar

from opentelemetry import context as otel_context
from opentelemetry import trace
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

session_id_var: ContextVar[str | None] = ContextVar("session_id", default=None)
user_hash_var: ContextVar[str | None] = ContextVar("user_hash", default=None)

_tracing_ready = False


class SessionContextFilter(logging.Filter):
    """Adds session_id and user_hash to every record (turn_index is passed per call via `extra`)."""

    def filter(self, record: logging.LogRecord) -> bool:
        if getattr(record, "session_id", None) is None:
            record.session_id = session_id_var.get()
        if getattr(record, "user_hash", None) is None:
            record.user_hash = user_hash_var.get()
        return True


def install_log_context() -> None:
    root = logging.getLogger()
    if not any(isinstance(f, SessionContextFilter) for f in root.filters):
        root.addFilter(SessionContextFilter())
    for handler in root.handlers:
        if not any(isinstance(f, SessionContextFilter) for f in handler.filters):
            handler.addFilter(SessionContextFilter())


def bind_session(session_id: str, user_hash: str | None) -> None:
    session_id_var.set(session_id)
    user_hash_var.set(user_hash)
    install_log_context()


def setup_tracing(endpoint: str | None, service_name: str = "vic-agent") -> None:
    """Exports spans over OTLP/HTTP when an endpoint is configured; LiveKit's own spans share the provider."""
    global _tracing_ready
    if _tracing_ready or not endpoint:
        return
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    provider = TracerProvider(resource=Resource.create({"service.name": service_name}))
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=f"{endpoint.rstrip('/')}/v1/traces")))
    trace.set_tracer_provider(provider)
    try:
        from livekit.agents.telemetry import set_tracer_provider

        set_tracer_provider(provider)
    except ImportError:
        pass
    _tracing_ready = True


def attach_parent(traceparent: str | None) -> object | None:
    """Makes the API's span the parent of everything this job does. Returns a token for detach."""
    if not traceparent:
        return None
    ctx = TraceContextTextMapPropagator().extract({"traceparent": traceparent})
    return otel_context.attach(ctx)


tracer = trace.get_tracer("vic-agent")
