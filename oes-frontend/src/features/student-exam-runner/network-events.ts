import { type ProctorEventInput } from '@/types/exam-runner';

import { newEventId } from './proctor-monitor';

/**
 * Disconnect and reconnect events wait here until the server can be reached again, then go out
 * in the order they happened (with their real times, which the server clamps). One continuous
 * outage is one pair: a disconnect while one is already open, or a reconnect without one, is
 * not added. The server drops the same duplicates, this just avoids the traffic.
 */
export class NetworkEventLog {
  private readonly queue: ProctorEventInput[] = [];
  private open = false;
  private flushing = false;

  get size(): number {
    return this.queue.length;
  }

  disconnected(at: Date, connectionType?: string): void {
    if (this.open) return;
    this.open = true;
    this.queue.push({
      eventType: 'NETWORK_DISCONNECTED',
      eventId: newEventId(),
      occurredAt: at.toISOString(),
      ...(connectionType ? { metadata: { connectionType } } : {}),
    });
  }

  reconnected(at: Date, pendingAnswers: number, connectionType?: string): void {
    if (!this.open) return;
    this.open = false;
    this.queue.push({
      eventType: 'NETWORK_RECONNECTED',
      eventId: newEventId(),
      occurredAt: at.toISOString(),
      metadata: { pendingAnswers, ...(connectionType ? { connectionType } : {}) },
    });
  }

  /** Sends the waiting events one by one; stops at the first failure (they stay queued). */
  async flush(post: (event: ProctorEventInput) => Promise<unknown>): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length > 0) {
        const next = this.queue[0];
        if (!next) break;
        await post(next);
        this.queue.shift();
      }
    } catch {
      // Still offline or refused: try again with the next reconnect or clock sync.
    } finally {
      this.flushing = false;
    }
  }

  clear(): void {
    this.queue.length = 0;
  }
}

/** The browser's connection type ("4g", "wifi"…) when it says; never required. */
export function connectionType(): string | undefined {
  const connection = (navigator as Navigator & { connection?: { effectiveType?: unknown } })
    .connection;
  const value = connection?.effectiveType;
  return typeof value === 'string' && value !== '' ? value.slice(0, 20) : undefined;
}
