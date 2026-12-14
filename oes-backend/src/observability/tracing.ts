import {
  type Context,
  context,
  type Link,
  propagation,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';

import { safeErrorSummary, safeSpanAttributes, type SpanAttributes } from './span-attributes.js';

/**
 * Tracing facade (docs/apm-tracing-metrics-api.md). Only `@opentelemetry/api` is used here, so
 * the application code costs almost nothing while no SDK is registered (OTEL_ENABLED=false): the
 * API returns a no-op tracer whose spans do nothing. `src/telemetry.ts` registers the SDK.
 */
const TRACER = 'oes-backend';

export { SpanKind } from '@opentelemetry/api';

export function getTracer() {
  return trace.getTracer(TRACER);
}

export interface SpanOptions {
  readonly kind?: SpanKind;
  readonly links?: readonly Link[];
  /** Parent context; defaults to the active one. */
  readonly parent?: Context;
}

/**
 * Runs `fn` inside a child span of the active span. The attributes pass the allow-list; an error
 * marks the span and is rethrown unchanged, with only its class and a sanitized message recorded.
 */
export async function withSpan<T>(
  name: string,
  attributes: SpanAttributes,
  fn: (span: Span) => Promise<T> | T,
  options: SpanOptions = {},
): Promise<T> {
  const tracer = getTracer();
  const span = tracer.startSpan(
    name,
    {
      kind: options.kind ?? SpanKind.INTERNAL,
      attributes: safeSpanAttributes(attributes),
      ...(options.links ? { links: [...options.links] } : {}),
    },
    options.parent ?? context.active(),
  );
  try {
    return await context.with(trace.setSpan(options.parent ?? context.active(), span), () =>
      fn(span),
    );
  } catch (error: unknown) {
    markSpanFailed(span, error);
    throw error;
  } finally {
    span.end();
  }
}

export function markSpanFailed(span: Span, error: unknown): void {
  const summary = safeErrorSummary(error);
  span.setAttribute('error.type', summary.type);
  span.setStatus({ code: SpanStatusCode.ERROR, message: summary.message });
}

/** Trace and span ids of the active span, or undefined when there is none (tracing off). */
export function currentTraceIds(): { traceId: string; spanId: string } | undefined {
  const span = trace.getActiveSpan();
  if (!span) return undefined;
  const spanContext = span.spanContext();
  if (!trace.isSpanContextValid(spanContext)) return undefined;
  return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}

export interface TraceCarrier {
  traceparent?: string;
  tracestate?: string;
}

/** The W3C headers of the active span (for an outbound call or a queue message). Empty when off. */
export function injectTraceContext(): TraceCarrier {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  const result: TraceCarrier = {};
  if (carrier.traceparent) result.traceparent = carrier.traceparent;
  if (carrier.tracestate) result.tracestate = carrier.tracestate;
  return result;
}

/** The context carried by `traceparent`/`tracestate`; the root context when absent or invalid. */
export function extractTraceContext(carrier: TraceCarrier | undefined): Context {
  if (!carrier?.traceparent) return ROOT_CONTEXT;
  return propagation.extract(ROOT_CONTEXT, carrier);
}

/** A span link to the producer of a message, or none when the message carried no valid context. */
export function linkFrom(carrier: TraceCarrier | undefined): Link[] {
  const remote = trace.getSpanContext(extractTraceContext(carrier));
  return remote && trace.isSpanContextValid(remote) ? [{ context: remote }] : [];
}

let active = false;

/** Set by the SDK bootstrap: whether spans are being recorded and exported. */
export function setTracingActive(value: boolean): void {
  active = value;
}

export function tracingActive(): boolean {
  return active;
}
