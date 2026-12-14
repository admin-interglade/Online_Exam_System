import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino';

import type { AppConfig } from '../config/index.js';

import { PROCESS_CORRELATION_ID } from './correlation.js';
import { sanitizeLogValue, sanitizeString } from './log-sanitizer.js';
import { getRequestContext } from './request-context.js';
import { currentTraceIds } from './tracing.js';

export type { Logger } from 'pino';

/**
 * Structured JSON logging (pino), one line per event (docs/structured-logging-api.md):
 *
 *   timestamp (ISO-8601 UTC)  level (DEBUG|INFO|WARN|ERROR|FATAL)  service  environment  version
 *   message  correlationId (always)  requestId userId role attemptId examId ... (when known)
 *
 * The correlation id, request id, user, role and business identifiers come from the operation's
 * async context (`request-context.ts`), so call sites never pass them by hand. Every line goes
 * through the central sanitizer (`log-sanitizer.ts`) before it is written. Logging never throws
 * into the caller: pino writes to stdout asynchronously and a failing sink is swallowed.
 *
 * Level guide:
 *   fatal: process cannot continue        error: request failed on our side (5xx), needs attention
 *   warn:  degraded or suspicious (4xx security rejections, slow queries, retries)
 *   info:  lifecycle and request summaries debug/trace: local diagnosis only
 */

/** Marks a logger whose bindings already carry `correlationId`/`requestId`. Inherited by children. */
const BOUND = Symbol.for('oes.logger.bound');

/** A child logger that carries the operation's ids itself (used before a context exists). */
export function bindLogger(logger: Logger, bindings: Record<string, unknown>): Logger {
  const child = logger.child(bindings);
  Object.defineProperty(child, BOUND, { value: true });
  return child;
}

export function buildLoggerOptions(config: AppConfig): LoggerOptions {
  const serviceName = config.app.name;
  return {
    level: config.logging.level,
    messageKey: 'message',
    base: { environment: config.env, version: config.app.version },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label) => ({ level: label.toUpperCase() }),
      log: (object) => sanitizeLogValue(object),
    },
    hooks: {
      logMethod(args, method) {
        // Exception messages and free text can carry secrets: scan the message too.
        const index = typeof args[0] === 'string' ? 0 : 1;
        const text = args[index];
        if (typeof text === 'string') args[index] = sanitizeString(text);
        method.apply(this, args);
      },
    },
    mixin(_object, _level, logger) {
      const context = getRequestContext();
      const fields: Record<string, unknown> = { service: context?.service ?? serviceName };
      if (!(BOUND in (logger as object))) {
        fields.correlationId = context?.correlationId ?? PROCESS_CORRELATION_ID;
        if (context?.requestId) fields.requestId = context.requestId;
      }
      const trace = currentTraceIds();
      if (trace) {
        fields.traceId = trace.traceId;
        fields.spanId = trace.spanId;
      }
      if (context) {
        const principal = context.principal;
        if (principal) {
          fields.userId = principal.userId;
          const role = principal.roles[0];
          if (role) fields.role = role;
        }
        if (context.fields) Object.assign(fields, context.fields);
      }
      return fields;
    },
    // No pino `redact`: its wildcard paths cost about 12 microseconds per line, and the central
    // sanitizer (formatters.log) masks the same keys, at any depth, in a fraction of that.
    serializers: {
      err: pino.stdSerializers.err,
      // Query strings can carry tokens, so request URLs are logged without them.
      req: (req: {
        method: string;
        url: string;
        ip?: string;
        headers?: Record<string, unknown>;
      }) => ({
        method: req.method,
        path: req.url.split('?')[0],
        ip: req.ip,
        userAgent: req.headers?.['user-agent'],
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    ...(config.logging.pretty
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l' } } }
      : {}),
  };
}

let rootLogger: Logger | undefined;

/**
 * `destination` is for tests (an in-memory stream); the process uses stdout. The logger created
 * last is the one `getLogger()` falls back to outside a request.
 */
export function createLogger(config: AppConfig, destination?: DestinationStream): Logger {
  const options = buildLoggerOptions(config);
  const logger =
    config.logging.pretty && !destination
      ? pino(options)
      : pino(options, safeStream(destination ?? pino.destination({ dest: 1, sync: false })));
  rootLogger ??= logger;
  return logger;
}

/**
 * A failing sink (a closed pipe, a full buffer, a broken test stream) must never fail the request
 * that logged: writes are asynchronous (stdout is buffered, not awaited) and any error is dropped.
 */
export function safeStream(destination: DestinationStream): DestinationStream {
  return {
    write(chunk: string) {
      try {
        destination.write(chunk);
      } catch {
        // Dropped on purpose: logging never interrupts an exam operation.
      }
    },
  };
}

/** Makes `logger` the fallback of `getLogger()` (the server and the tests' app builders call it). */
export function setRootLogger(logger: Logger): void {
  rootLogger = logger;
}

/**
 * The logger for the current operation: the request's logger inside an HTTP request, else the
 * root logger (whose lines still carry the operation's ids through the async context). Use it in
 * services and repositories instead of passing a logger around.
 */
export function getLogger(): Logger {
  const logger = getRequestContext()?.log ?? rootLogger;
  if (!logger) {
    // Before the logger exists (very early startup): a silent logger, never a crash.
    return pino({ level: 'silent' });
  }
  return logger;
}

type EventLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * One structured business/security event (docs/structured-logging-api.md, section 5.5/5.6):
 * `operation` is a stable dotted name (`exam.start`, `auth.login.failed`) a dashboard can filter
 * on; the correlation id, user, role and attempt come from the operation's context. Pass ids only,
 * never names, e-mail addresses or answers. Never throws.
 */
export function logEvent(
  operation: string,
  message: string,
  fields: Record<string, unknown> = {},
  level: EventLevel = 'info',
): void {
  try {
    getLogger()[level]({ ...fields, operation }, message);
  } catch {
    // Logging must never break the operation.
  }
}
