import { env } from '@/app/configuration/env';

import { currentCorrelationId } from './correlation-scope';
import { sanitizeForLog, sanitizeString } from './log-sanitizer';
import { LogShipper } from './log-shipper';
import {
  LOG_LEVEL_RANK,
  type LogEntry,
  type LogFields,
  type LogIdentity,
  type LogLevel,
} from './log-types';

/**
 * The browser's one logging service (backend docs/structured-logging-api.md). Components and
 * services call `logger.info(...)`, never `console.*`. Every entry:
 *  - has the same field names as the server's JSON log lines and ALWAYS a correlation id;
 *  - passes the sanitizer before it is written (passwords, tokens, card data, e-mail addresses,
 *    images... are removed no matter what the caller passed);
 *  - goes to the console in development, and to the backend (batched, fire-and-forget) in other
 *    environments for the levels allowed by `VITE_CLIENT_LOG_LEVEL` (default WARN);
 *  - can never throw or slow the caller down.
 */
export interface LoggerOptions {
  service?: string;
  environment: string;
  /** Console output (development). `null` writes nothing to the console. */
  consoleLevel: LogLevel | null;
  /** Shipping to the backend. `null` ships nothing. */
  shipLevel: LogLevel | null;
  shipper?: LogShipper | null;
  /** Test seam for the console. */
  console?: Pick<Console, 'debug' | 'info' | 'warn' | 'error'>;
  now?: () => Date;
  correlationId?: () => string;
}

const KNOWN_FIELDS = new Set<string>([
  'operation',
  'correlationId',
  'requestId',
  'attemptId',
  'examId',
  'route',
  'method',
  'statusCode',
  'durationMs',
  'errorCode',
  'details',
  'error',
]);

const SERVICE = 'oes-frontend';

/**
 * A listener that sees every call before filtering (error tracking: breadcrumbs and captures).
 * It can never throw into the caller and is null unless error tracking is switched on.
 */
export type LogSink = (level: LogLevel, message: string, input: unknown) => void;
let logSink: LogSink | null = null;

export function setLogSink(next: LogSink | null): void {
  logSink = next;
}

function splitFields(input: unknown): LogFields {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input) || input instanceof Error) {
    return input instanceof Error ? { error: input } : { details: input };
  }
  const known: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (KNOWN_FIELDS.has(key)) known[key] = value;
    else rest[key] = value;
  }
  if (Object.keys(rest).length > 0) {
    known.details = known.details === undefined ? rest : { ...rest, details: known.details };
  }
  return known;
}

function safeText(value: unknown, max = 200): string | undefined {
  return typeof value === 'string' && value !== ''
    ? sanitizeString(value).slice(0, max)
    : undefined;
}

export class Logger {
  private identity: LogIdentity = {};

  constructor(private readonly options: LoggerOptions) {}

  setIdentity(identity: LogIdentity): void {
    this.identity = identity;
  }

  debug(message: string, fields?: unknown): void {
    this.write('DEBUG', message, fields);
  }
  info(message: string, fields?: unknown): void {
    this.write('INFO', message, fields);
  }
  warn(message: string, fields?: unknown): void {
    this.write('WARN', message, fields);
  }
  error(message: string, fields?: unknown): void {
    this.write('ERROR', message, fields);
  }

  /** Sends everything waiting now (used when the page is being hidden). */
  flush(): void {
    try {
      this.options.shipper?.flush();
    } catch {
      // Never throws.
    }
  }

  /** Builds an entry without writing it (tests). */
  build(level: LogLevel, message: string, input?: unknown): LogEntry {
    const fields = splitFields(input);
    const resolveId = this.options.correlationId ?? currentCorrelationId;
    const error = fields.error;
    const errorType = error instanceof Error ? error.name : undefined;
    const entry: LogEntry = {
      timestamp: (this.options.now?.() ?? new Date()).toISOString(),
      level,
      service: this.options.service ?? SERVICE,
      environment: this.options.environment,
      message: sanitizeString(message).slice(0, 500),
      correlationId: safeText(fields.correlationId, 64) ?? resolveId(),
    };
    const set = <K extends keyof LogEntry>(key: K, value: LogEntry[K] | undefined) => {
      if (value !== undefined) entry[key] = value;
    };
    set('userId', safeText(this.identity.userId, 64));
    set('role', safeText(this.identity.role, 32));
    set('requestId', safeText(fields.requestId, 64));
    set('attemptId', safeText(fields.attemptId, 64));
    set('examId', safeText(fields.examId, 64));
    set('operation', safeText(fields.operation, 80));
    set('route', safeText(fields.route, 200));
    set('method', safeText(fields.method, 10));
    set('statusCode', typeof fields.statusCode === 'number' ? fields.statusCode : undefined);
    set(
      'durationMs',
      typeof fields.durationMs === 'number' ? Math.round(fields.durationMs) : undefined,
    );
    set('errorCode', safeText(fields.errorCode, 80));
    set('errorType', errorType);
    const details: Record<string, unknown> = {};
    if (fields.details !== undefined) details.context = sanitizeForLog(fields.details);
    if (error !== undefined) details.error = sanitizeForLog(error);
    if (Object.keys(details).length > 0) entry.details = details;
    return entry;
  }

  private write(level: LogLevel, message: string, input?: unknown): void {
    try {
      logSink?.(level, message, input);
    } catch {
      // A sink failure must never reach the caller.
    }
    try {
      const { consoleLevel, shipLevel, shipper } = this.options;
      const toConsole =
        consoleLevel !== null && LOG_LEVEL_RANK[level] >= LOG_LEVEL_RANK[consoleLevel];
      const toShip =
        shipper != null && shipLevel !== null && LOG_LEVEL_RANK[level] >= LOG_LEVEL_RANK[shipLevel];
      if (!toConsole && !toShip) return;
      const entry = this.build(level, message, input);
      if (toConsole) {
        const sink = this.options.console ?? console;
        const method =
          level === 'DEBUG'
            ? 'debug'
            : level === 'INFO'
              ? 'info'
              : level === 'WARN'
                ? 'warn'
                : 'error';
        sink[method](`[OES] ${entry.message}`, entry);
      }
      if (toShip) shipper.add(entry);
    } catch {
      // A logging failure must never reach the caller.
    }
  }
}

function levelFromConfig(value: string | undefined): LogLevel | null {
  const upper = value?.trim().toUpperCase();
  if (upper === 'NONE' || upper === 'OFF') return null;
  return upper === 'DEBUG' || upper === 'INFO' || upper === 'WARN' || upper === 'ERROR'
    ? upper
    : 'WARN';
}

const isTest = import.meta.env.MODE === 'test';

function createShipper(): LogShipper | null {
  if (isTest || env.isDevelopment || typeof window === 'undefined') return null;
  return new LogShipper({ url: `${env.apiBaseUrl}/client-logs` });
}

const shipper = createShipper();

/** The app-wide logger. */
export const logger = new Logger({
  environment: import.meta.env.MODE,
  consoleLevel: env.isDevelopment ? 'DEBUG' : null,
  shipLevel: shipper ? levelFromConfig(import.meta.env.VITE_CLIENT_LOG_LEVEL) : null,
  shipper,
});

/** Sends the queue when the tab is hidden or closed, when the browser still lets it. */
if (shipper && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') logger.flush();
  });
  window.addEventListener('pagehide', () => {
    logger.flush();
  });
}

export function setLogIdentity(identity: LogIdentity): void {
  logger.setIdentity(identity);
}
