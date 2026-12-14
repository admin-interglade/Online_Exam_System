/**
 * W3C Trace Context for outgoing API calls (backend docs/apm-tracing-metrics-api.md, decision 8).
 *
 * `traceparent: 00-<32 hex trace id>-<16 hex span id>-<01|00>`. One business operation (the same
 * correlation id as OES-115) keeps ONE trace id, so a trace and its structured logs can be found
 * from each other; every request gets its own span id. The sampled flag is decided once per
 * trace from `VITE_TRACE_SAMPLE_RATIO` (default 0.1). The ids are random: they carry no user,
 * attempt or exam information.
 */

export const TRACEPARENT_HEADER = 'traceparent';
export const TRACEPARENT_PATTERN = /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/;

const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buffer);
  } else {
    for (let index = 0; index < bytes; index += 1) buffer[index] = Math.floor(Math.random() * 256);
  }
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A random non-zero id (an all-zero id is invalid in W3C Trace Context). */
function nonZeroHex(bytes: number, zero: string): string {
  let value = randomHex(bytes);
  while (value === zero) value = randomHex(bytes);
  return value;
}

export const newTraceId = (): string => nonZeroHex(16, ZERO_TRACE);
export const newSpanId = (): string => nonZeroHex(8, ZERO_SPAN);

export function formatTraceparent(traceId: string, spanId: string, sampled: boolean): string {
  return `00-${traceId}-${spanId}-${sampled ? '01' : '00'}`;
}

export function parseTraceparent(
  value: string,
): { traceId: string; spanId: string; sampled: boolean } | null {
  if (!TRACEPARENT_PATTERN.test(value)) return null;
  const [, traceId = '', spanId = '', flags = ''] = value.split('-');
  if (traceId === ZERO_TRACE || spanId === ZERO_SPAN) return null;
  return { traceId, spanId, sampled: flags === '01' };
}

/** `VITE_TRACE_SAMPLE_RATIO`: a number from 0 to 1; anything else means the default. */
export function sampleRatioFrom(value: string | undefined, fallback = 0.1): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

interface TraceState {
  traceId: string;
  sampled: boolean;
  lastUsedAt: number;
}

const MAX_TRACES = 200;
const TRACE_TTL_MS = 30 * 60_000;

/** The trace of each business operation, keyed by its OES-115 correlation id. */
export class TraceContexts {
  private readonly traces = new Map<string, TraceState>();

  constructor(
    private readonly ratio: () => number,
    private readonly random: () => number = Math.random,
    private readonly now: () => number = () => Date.now(),
  ) {}

  forOperation(correlationId: string): { traceId: string; sampled: boolean } {
    const at = this.now();
    let state = this.traces.get(correlationId);
    if (!state) {
      this.prune(at);
      state = { traceId: newTraceId(), sampled: this.random() < this.ratio(), lastUsedAt: at };
      this.traces.set(correlationId, state);
    }
    state.lastUsedAt = at;
    return { traceId: state.traceId, sampled: state.sampled };
  }

  /** The header for one request of an operation: same trace id, a new span id. */
  header(correlationId: string): string {
    const { traceId, sampled } = this.forOperation(correlationId);
    return formatTraceparent(traceId, newSpanId(), sampled);
  }

  /** The trace id of an operation, when it has one (support can quote it). */
  traceIdOf(correlationId: string): string | null {
    return this.traces.get(correlationId)?.traceId ?? null;
  }

  private prune(at: number): void {
    if (this.traces.size < MAX_TRACES) return;
    for (const [key, state] of this.traces) {
      if (at - state.lastUsedAt > TRACE_TTL_MS || this.traces.size >= MAX_TRACES) {
        this.traces.delete(key);
        if (this.traces.size < MAX_TRACES * 0.75) break;
      }
    }
  }

  get size(): number {
    return this.traces.size;
  }
}
