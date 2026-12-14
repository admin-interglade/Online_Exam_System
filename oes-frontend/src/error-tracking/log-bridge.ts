import { type LogLevel, setLogSink } from '@/services/logger';

import { recordBreadcrumb } from './breadcrumbs';
import { captureError, toError } from './capture';

/**
 * Feeds error tracking from the OES-115 logger, so no call site talks to the SDK:
 *  - every log call that names an operation becomes a safe breadcrumb;
 *  - an ERROR line that is not an API response (the API interceptor reports those) is reported;
 *  - a WARN line of an exam-critical operation (answer save/sync, system check, proctoring) is
 *    reported as a warning, once a minute per operation.
 */
const CRITICAL_WARN_OPERATIONS = new Set([
  'exam.answer.save',
  'exam.answers.sync',
  'exam.system_check',
  'proctoring.event_failed',
  'proctoring.init',
  'exam.paper',
  'exam.submit',
]);

const LEVELS: Record<LogLevel, 'debug' | 'info' | 'warning' | 'error'> = {
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warning',
  ERROR: 'error',
};

function asFields(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !(input instanceof Error)
    ? (input as Record<string, unknown>)
    : {};
}

export function installLogBridge(): () => void {
  setLogSink((level, message, input) => {
    const fields = asFields(input);
    const operation = typeof fields.operation === 'string' ? fields.operation : undefined;
    if (level !== 'DEBUG' && operation) {
      recordBreadcrumb(operation, LEVELS[level], fields);
    }
    const error = input instanceof Error ? input : fields.error;
    const statusCode = typeof fields.statusCode === 'number' ? fields.statusCode : undefined;
    if (level === 'ERROR' && statusCode === undefined && fields.route === undefined) {
      captureError(error ?? new Error(message), {
        operation,
        component: 'logger',
        level: 'error',
        ...(typeof fields.errorCode === 'string' ? { errorCode: fields.errorCode } : {}),
      });
    } else if (
      level === 'WARN' &&
      operation &&
      fields.route === undefined &&
      CRITICAL_WARN_OPERATIONS.has(operation)
    ) {
      // Lines with a route come from the API interceptor, which reports them itself.
      const err = error instanceof Error ? error : toError(message);
      captureError(err, {
        operation,
        component: 'exam-runner',
        level: 'warning',
        ...(typeof fields.errorCode === 'string' ? { errorCode: fields.errorCode } : {}),
      });
    }
  });
  return () => {
    setLogSink(null);
  };
}
