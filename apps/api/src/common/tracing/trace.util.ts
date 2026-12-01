import { context, trace, type Span } from '@opentelemetry/api';

/**
 * Returns a W3C traceparent for the active span, so the agent can continue the
 * same trace: browser token request -> agent turns -> retrieval -> DB writes.
 * Returns null when tracing is disabled (no active, sampled span).
 */
export function currentTraceparent(): { traceparent: string; traceId: string } | null {
  const span = trace.getSpan(context.active());
  const ctx = span?.spanContext();
  if (!ctx || !trace.isSpanContextValid(ctx)) return null;
  const flags = ctx.traceFlags.toString(16).padStart(2, '0');
  return { traceparent: `00-${ctx.traceId}-${ctx.spanId}-${flags}`, traceId: ctx.traceId };
}

const tracer = trace.getTracer('vic-api');

/** Runs fn inside a named span; records exceptions and always ends the span. */
export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: 2 });
      throw err;
    } finally {
      span.end();
    }
  });
}
