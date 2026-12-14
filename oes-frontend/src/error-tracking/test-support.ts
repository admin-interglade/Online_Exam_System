import { type BrowserOptions, type ErrorEvent } from '@sentry/react';

/** A fake transport: records every envelope instead of calling the network. */
export interface FakeTransport {
  transport: BrowserOptions['transport'];
  events: () => ErrorEvent[];
  raw: () => string[];
}

type SentEnvelope = [unknown, [unknown, unknown][]];

export function createFakeTransport(options: { fail?: boolean } = {}): FakeTransport {
  const envelopes: SentEnvelope[] = [];
  const transport: BrowserOptions['transport'] = () => ({
    send: (envelope: unknown) => {
      if (options.fail) return Promise.reject(new Error('transport down'));
      envelopes.push(envelope as SentEnvelope);
      return Promise.resolve({});
    },
    flush: () => Promise.resolve(true),
  });
  return {
    transport,
    events: () =>
      envelopes.flatMap((envelope) =>
        envelope[1]
          .map(([, payload]) => payload as Record<string, unknown>)
          .filter((payload) => 'event_id' in payload)
          .map((payload) => payload as unknown as ErrorEvent),
      ),
    raw: () => envelopes.map((envelope) => JSON.stringify(envelope)),
  };
}

export const TEST_DSN = 'https://publickey@o0.ingest.sentry.io/1';
