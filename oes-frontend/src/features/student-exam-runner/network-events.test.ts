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
          occurredAt: '2026-12-12T10:00:00.000Z',
          metadata: { connectionType: 'wifi' },
        },
      ],
      [
        {
          eventType: 'NETWORK_RECONNECTED',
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
    const ok = vi.fn(() => Promise.resolve(true));
    await log.flush(ok);
    expect(ok).toHaveBeenCalledTimes(2);
    expect(log.size).toBe(0);
  });
});
