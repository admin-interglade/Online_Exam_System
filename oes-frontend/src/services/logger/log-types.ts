/**
 * Types of the browser logger (backend docs/structured-logging-api.md). Entries use the same
 * field names as the server's JSON log lines, so one search works on both.
 */
export const LOG_LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Lower number = more verbose. */
export const LOG_LEVEL_RANK: Readonly<Record<LogLevel, number>> = {
  DEBUG: 10,
  INFO: 20,
  WARN: 30,
  ERROR: 40,
};

/** Fields a caller may add to one log call. Everything is sanitized before it is written. */
export interface LogFields {
  /** Business operation, e.g. `exam.start`, `auth.login`, `answers.sync`. */
  operation?: string;
  /** Overrides the ambient correlation id (rarely needed). */
  correlationId?: string;
  requestId?: string;
  attemptId?: string;
  examId?: string;
  /** Route template (no ids, no query string), e.g. `/student/exams/:id/start`. */
  route?: string;
  method?: string;
  statusCode?: number;
  durationMs?: number;
  /** A safe, stable error code (`ANSWER_SAVE_FAILED`, `network`, ...). */
  errorCode?: string;
  /** Free-form details; sanitized, size limited. */
  details?: unknown;
  /** An error object: only its name, safe code and sanitized message are kept (never a stack). */
  error?: unknown;
}

/** One structured log line, as written to the console in development and shipped otherwise. */
export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  service: string;
  environment: string;
  message: string;
  correlationId: string;
  userId?: string;
  role?: string;
  attemptId?: string;
  examId?: string;
  operation?: string;
  route?: string;
  method?: string;
  statusCode?: number;
  durationMs?: number;
  requestId?: string;
  errorCode?: string;
  errorType?: string;
  details?: unknown;
}

/** Who is signed in; set by the app when the session changes. Never holds a name or email. */
export interface LogIdentity {
  userId?: string;
  role?: string;
}
