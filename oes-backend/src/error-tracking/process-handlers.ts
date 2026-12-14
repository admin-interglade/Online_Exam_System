import type { Logger } from 'pino';

import { captureError, getErrorTracker } from './error-tracker.js';

/**
 * Reports process-level failures (docs/error-tracking-api.md decision 7). The existing
 * `close-with-grace` handler still logs, drains and exits; this only adds the report and starts a
 * flush, so a crash that kills the process does not lose its own event. Nothing here throws.
 */
export function installProcessErrorHandlers(logger: Logger): void {
  const report = (kind: 'uncaughtException' | 'unhandledRejection') => (reason: unknown) => {
    try {
      const error = reason instanceof Error ? reason : new Error(`non-error ${kind}`);
      const eventId = captureError(error, {
        level: 'fatal',
        component: 'process',
        operation: `process.${kind}`,
      });
      if (eventId) logger.fatal({ sentryEventId: eventId, errorCode: kind }, 'error reported');
      // Started now; the shutdown hook waits for it before the process exits.
      void getErrorTracker().flush(2_000);
    } catch {
      // Reporting never changes how the process fails.
    }
  };
  process.on('uncaughtException', report('uncaughtException'));
  process.on('unhandledRejection', report('unhandledRejection'));
}
