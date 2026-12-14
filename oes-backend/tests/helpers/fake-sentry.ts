import * as Sentry from '@sentry/node';

import { ErrorTracker, type ErrorTrackerOptions } from '../../src/error-tracking/error-tracker.js';

/** One event as the transport received it (the Sentry envelope, decoded). */
export type SentEvent = Record<string, unknown> & {
  level?: string;
  release?: string;
  environment?: string;
  tags?: Record<string, string>;
  user?: Record<string, unknown>;
  fingerprint?: string[];
  contexts?: Record<string, Record<string, unknown>>;
  breadcrumbs?: { category?: string; message?: string; data?: Record<string, unknown> }[];
  exception?: { values?: { type?: string; value?: string }[] };
  message?: string;
  request?: Record<string, unknown>;
};

export interface FakeSentry {
  readonly tracker: ErrorTracker;
  readonly events: SentEvent[];
  /** Resolves when queued events have reached the fake transport. */
  readonly drain: () => Promise<void>;
}

function decode(body: string | Uint8Array): SentEvent[] {
  const text = typeof body === 'string' ? body : Buffer.from(body).toString('utf8');
  const lines = text.split('\n').filter(Boolean);
  const events: SentEvent[] = [];
  for (let i = 0; i + 1 < lines.length; i += 1) {
    try {
      const header = JSON.parse(lines[i] as string) as { type?: string };
      if (header.type === 'event') events.push(JSON.parse(lines[i + 1] as string) as SentEvent);
    } catch {
      // Not a JSON line (a binary attachment): skip.
    }
  }
  return events;
}

/**
 * A tracker wired to a fake transport: no network, ever. `transport` receives each envelope the
 * SDK would have posted and stores the decoded events.
 */
export function fakeSentry(options: Partial<ErrorTrackerOptions> = {}): FakeSentry {
  const events: SentEvent[] = [];
  const tracker = new ErrorTracker({
    dsn: 'https://publickey@sentry.invalid/1',
    environment: 'test',
    version: '2026.10.30.1',
    service: 'api',
    transport: (transportOptions) =>
      Sentry.createTransport(transportOptions, (request) => {
        events.push(...decode(request.body));
        return Promise.resolve({ statusCode: 200 });
      }),
    ...options,
  });
  return {
    tracker,
    events,
    drain: async () => {
      await tracker.flush(2_000);
    },
  };
}
