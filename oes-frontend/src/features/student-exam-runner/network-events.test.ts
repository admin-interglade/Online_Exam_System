import { describe, expect, it, vi } from 'vitest';

import { NetworkEventLog } from './network-events';

const at = (s: number) => new Date(Date.UTC(2026, 11, 12, 10, 0, s));

describe('the network event log', () => {
  it('records one pair per outage, in order, with the pending count', async () => {
    const log = new NetworkEventLog();
    log.disconnected(at(0), 'wifi');
    log.disconnected(at(5)); // still the same outage
    log.reconnected(at(60), 3);
    log.reconnected(at(61), 3); // nothing to reconnect from
    expect(log.size).toBe(2);
    const post = vi.fn(() => Promise.resolve(true));
    await log.flush(post);
    expect(post.mock.calls).toEqual([
      [
        {
          eventType: 'NETWORK_DISCONNECTED',
          eventId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) as unknown,
          occurredAt: '2026-12-12T10:00:00.000Z',
          metadata: { connectionType: 'wifi' },
        },
      ],
      [
        {
          eventType: 'NETWORK_RECONNECTED',
          eventId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) as unknown,
          occurredAt: '2026-12-12T10:01:00.000Z',
          metadata: { pendingAnswers: 3 },
        },
      ],
    ]);
    expect(log.size).toBe(0);
  });

  it('keeps events that could not be sent and sends them next time', async () => {
    const log = new NetworkEventLog();
    log.disconnected(at(0));
    log.reconnected(at(10), 0);
    const post = vi.fn(() => Promise.reject(new Error('offline')));
    await log.flush(post);
    expect(log.size).toBe(2);
    const ok = vi.fn((_event: unknown) => Promise.resolve(true));
    await log.flush(ok);
    expect(ok).toHaveBeenCalledTimes(2);
    // A retry sends the same event ids, so the server stores each event once.
    const firstIds = (post.mock.calls as unknown as [{ eventId?: string }][]).map(
      ([event]) => event.eventId,
    );
    expect(firstIds[0]).toBe((ok.mock.calls[0]?.[0] as { eventId?: string }).eventId);
    expect(log.size).toBe(0);
  });
});
