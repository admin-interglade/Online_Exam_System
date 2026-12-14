/* eslint-disable no-restricted-properties -- bootstrap: runs before the configuration is loaded */
import { ErrorTracker, setErrorTracker } from './error-tracker.js';
import { releaseVersion } from './release.js';

/**
 * Starts the error tracker from the environment (docs/error-tracking-api.md). `telemetry.ts`
 * calls it first, before the application and its routes load, so start-up failures are reported
 * too. The same variables are validated in config/env.schema.ts, so a typo still fails at start.
 *
 * Without SENTRY_DSN, in the test runner, or when initialization fails, the tracker stays a
 * no-op and the application is unaffected.
 */
export function initErrorTrackingFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ErrorTracker | undefined {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn || env.VITEST || env.NODE_ENV === 'test') return undefined;
  try {
    const number = (value: string | undefined, fallback: number) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
    };
    const tracker = new ErrorTracker({
      dsn,
      environment: env.APP_ENV ?? 'local',
      version: releaseVersion({
        releaseVersion: env.RELEASE_VERSION,
        packageVersion: env.npm_package_version,
        gitSha: env.GIT_SHA,
      }),
      service: env.ERROR_TRACKING_SERVICE_NAME?.trim() || 'api',
      maxEventsPerMinute: number(env.ERROR_TRACKING_MAX_EVENTS_PER_MINUTE, 30),
      maxPerFingerprintPerMinute: number(env.ERROR_TRACKING_MAX_PER_FINGERPRINT_PER_MINUTE, 10),
    });
    if (!tracker.enabled) return undefined;
    setErrorTracker(tracker);
    return tracker;
  } catch {
    return undefined;
  }
}
