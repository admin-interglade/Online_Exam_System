import { type LogEntry } from './log-types';

/**
 * Batches log entries and sends them to the backend's `POST /client-logs` without ever blocking
 * the app: the send is fire-and-forget (`sendBeacon`, else `fetch` with `keepalive`), failures
 * are ignored and the queue is bounded. Logging must never disturb a student during an exam.
 */
export interface ShipperOptions {
  /** Absolute URL of `POST /client-logs`. */
  url: string;
  /** Test seam: replaces the network send. Returns nothing; may throw (ignored). */
  send?: (url: string, body: string) => void;
  flushAfterMs?: number;
  maxBatch?: number;
  /** The server accepts at most 16 KB and 20 entries per request. */
  maxBodyChars?: number;
  /** At most this many entries are accepted per minute; the rest are dropped. */
  maxPerMinute?: number;
  now?: () => number;
}

const MAX_QUEUE = 100;
const MAX_DETAIL_KEYS = 20;

/** What `POST /client-logs` accepts per entry (strict schema: anything else is a 400). */
export interface WireLogEntry {
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  correlationId?: string;
  operation?: string;
  errorCode?: string;
  attemptId?: string;
  route?: string;
  details?: Record<string, string | number | boolean | null>;
}

function flatten(
  value: unknown,
  prefix: string,
  out: Record<string, string | number | boolean | null>,
  depth = 0,
): void {
  if (Object.keys(out).length >= MAX_DETAIL_KEYS) return;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    out[prefix.slice(0, 60)] = value;
  } else if (typeof value === 'string') {
    out[prefix.slice(0, 60)] = value.slice(0, 500);
  } else if (value !== undefined && typeof value === 'object' && depth < 4) {
    for (const [key, inner] of Object.entries(value)) {
      flatten(inner, prefix ? `${prefix}.${key}` : key, out, depth + 1);
    }
  }
}

/**
 * Maps a sanitized entry to the wire format: lower-case level, only the fields the server
 * accepts, and everything else (status, duration, exam id, error type, nested details) as flat
 * scalar `details`. The user id and role are not sent: the server knows them from the session.
 */
export function toWireEntry(entry: LogEntry): WireLogEntry {
  const details: Record<string, string | number | boolean | null> = {};
  if (entry.statusCode !== undefined) details.statusCode = entry.statusCode;
  if (entry.durationMs !== undefined) details.durationMs = entry.durationMs;
  if (entry.examId) details.examId = entry.examId;
  if (entry.errorType) details.errorType = entry.errorType;
  if (entry.method) details.method = entry.method;
  if (entry.requestId) details.requestId = entry.requestId;
  flatten(entry.details, '', details);
  return {
    timestamp: entry.timestamp,
    level: entry.level.toLowerCase() as WireLogEntry['level'],
    message: entry.message.slice(0, 500),
    correlationId: entry.correlationId,
    ...(entry.operation ? { operation: entry.operation } : {}),
    ...(entry.errorCode ? { errorCode: entry.errorCode } : {}),
    ...(entry.attemptId ? { attemptId: entry.attemptId } : {}),
    ...(entry.route ? { route: entry.route } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

function defaultSend(url: string, body: string): void {
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const accepted = navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
    if (accepted) return;
  }
  if (typeof fetch === 'function') {
    void fetch(url, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive: true,
    }).catch(() => undefined);
  }
}

export class LogShipper {
  private queue: LogEntry[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private windowStart = 0;
  private windowCount = 0;
  private readonly flushAfterMs: number;
  private readonly maxBatch: number;
  private readonly maxBodyChars: number;
  private readonly maxPerMinute: number;
  private readonly now: () => number;
  private readonly send: (url: string, body: string) => void;

  constructor(private readonly options: ShipperOptions) {
    this.flushAfterMs = options.flushAfterMs ?? 5_000;
    this.maxBatch = options.maxBatch ?? 20;
    this.maxBodyChars = options.maxBodyChars ?? 15_000;
    this.maxPerMinute = options.maxPerMinute ?? 100;
    this.now = options.now ?? (() => Date.now());
    this.send = options.send ?? defaultSend;
  }

  get pending(): number {
    return this.queue.length;
  }

  add(entry: LogEntry): void {
    const at = this.now();
    if (at - this.windowStart > 60_000) {
      this.windowStart = at;
      this.windowCount = 0;
    }
    if (this.windowCount >= this.maxPerMinute || this.queue.length >= MAX_QUEUE) return;
    this.windowCount += 1;
    this.queue.push(entry);
    if (this.queue.length >= this.maxBatch) {
      this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.flush();
      }, this.flushAfterMs);
    }
  }

  /** Sends everything waiting, in as many requests as the size limits need. */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const entries = this.queue;
    this.queue = [];
    let batch: WireLogEntry[] = [];
    let size = 0;
    const emit = () => {
      if (batch.length === 0) return;
      try {
        this.send(this.options.url, JSON.stringify({ entries: batch }));
      } catch {
        // Ignored: a log that cannot be sent is dropped.
      }
      batch = [];
      size = 0;
    };
    for (const source of entries) {
      const wire = toWireEntry(source);
      let text = JSON.stringify(wire);
      if (text.length > this.maxBodyChars - 50) {
        // One oversized entry keeps its message but loses its details.
        text = JSON.stringify({ ...wire, details: undefined });
        if (text.length > this.maxBodyChars - 50) continue;
      }
      if (batch.length >= this.maxBatch || size + text.length + 20 > this.maxBodyChars) emit();
      batch.push(JSON.parse(text) as WireLogEntry);
      size += text.length + 1;
    }
    emit();
  }
}
