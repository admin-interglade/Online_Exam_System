import { metadataProblem, type ProctorEventType } from './exam-runner.rules.js';

/**
 * Pure rules of proctoring event ingestion (docs/proctoring-events-api.md): what happens to each
 * event of a batch, decided before anything is written. No database, no HTTP.
 */

/** Events one batch may carry. */
export const MAX_BATCH_EVENTS = 50;

/**
 * How long after an attempt ended the browser may still deliver the events it buffered while
 * offline. Only events that happened before the end are kept; they are recorded for review and
 * never count toward the (already finished) attempt's policy.
 */
export const LATE_EVENT_GRACE_MS = 24 * 60 * 60 * 1000;

/** The browser's clock may run a little ahead of the server's: tolerated past the end. */
export const CLOCK_SKEW_MS = 60_000;

export type IngestStatus = 'STORED' | 'DUPLICATE' | 'DROPPED' | 'REJECTED';

/** Why an event was not stored. */
export type IngestReason =
  'EVENT_LIMIT' | 'REPEATED_NETWORK_STATE' | 'AFTER_ATTEMPT_END' | 'INVALID_METADATA';

export interface IncomingEvent {
  readonly eventType: ProctorEventType;
  readonly eventId?: string | undefined;
  readonly occurredAt: string;
  readonly metadata?: Record<string, string | number | boolean> | undefined;
}

export type IngestDecision =
  | { readonly action: 'STORE' }
  | {
      readonly action: 'DUPLICATE';
      /** The stored event's severity (null when the duplicate is earlier in the same batch). */
      readonly severity: 'INFO' | 'WARNING' | 'CRITICAL' | null;
    }
  | { readonly action: 'DROP'; readonly reason: Exclude<IngestReason, 'INVALID_METADATA'> }
  | { readonly action: 'REJECT'; readonly reason: 'INVALID_METADATA'; readonly message: string };

type NetworkState = 'NETWORK_DISCONNECTED' | 'NETWORK_RECONNECTED' | null;

/**
 * Decides each event of a batch, in the order sent (the browser sends them in the order they
 * happened):
 * - an `eventId` already stored, or earlier in the batch, is a DUPLICATE (nothing written);
 * - metadata that does not fit its type is REJECTED (the browser drops it: a retry cannot help);
 * - for an attempt that has ended, an event from after the end is DROPPED;
 * - a disconnect while one is open, or a reconnect without one, is DROPPED (one outage, one pair);
 * - past `cap` stored events per attempt the rest are DROPPED.
 */
export function planBatch(
  events: readonly IncomingEvent[],
  state: {
    /** Stored client event ids of the attempt with their severity. */
    known: ReadonlyMap<string, 'INFO' | 'WARNING' | 'CRITICAL'>;
    latestNetwork: NetworkState;
    /** Events the attempt already has. */
    stored: number;
    cap: number;
    /** When the attempt ended; null while it runs. */
    endedAt: Date | null;
  },
): IngestDecision[] {
  const seen = new Set<string>();
  let network = state.latestNetwork;
  let total = state.stored;
  return events.map((event): IngestDecision => {
    if (event.eventId !== undefined) {
      const severity = state.known.get(event.eventId);
      if (severity !== undefined) return { action: 'DUPLICATE', severity };
      if (seen.has(event.eventId)) return { action: 'DUPLICATE', severity: null };
      seen.add(event.eventId);
    }
    const problem = metadataProblem(event.eventType, event.metadata);
    if (problem) return { action: 'REJECT', reason: 'INVALID_METADATA', message: problem };
    if (
      state.endedAt !== null &&
      new Date(event.occurredAt).getTime() > state.endedAt.getTime() + CLOCK_SKEW_MS
    ) {
      return { action: 'DROP', reason: 'AFTER_ATTEMPT_END' };
    }
    if (event.eventType === 'NETWORK_DISCONNECTED' || event.eventType === 'NETWORK_RECONNECTED') {
      const repeated =
        event.eventType === 'NETWORK_DISCONNECTED'
          ? network === 'NETWORK_DISCONNECTED'
          : network !== 'NETWORK_DISCONNECTED';
      if (repeated) return { action: 'DROP', reason: 'REPEATED_NETWORK_STATE' };
    }
    if (total >= state.cap) return { action: 'DROP', reason: 'EVENT_LIMIT' };
    if (event.eventType === 'NETWORK_DISCONNECTED' || event.eventType === 'NETWORK_RECONNECTED') {
      network = event.eventType;
    }
    total += 1;
    return { action: 'STORE' };
  });
}

/** The event's time inside the attempt: the browser's claim, clamped to [start, end]. */
export function clampToAttempt(claimed: Date, startedAt: Date, end: Date): Date {
  return new Date(Math.min(Math.max(claimed.getTime(), startedAt.getTime()), end.getTime()));
}

/** Whether a finished attempt still takes the events the browser buffered while offline. */
export function acceptsLateEvents(endedAt: Date | null, now: Date): boolean {
  return endedAt !== null && now.getTime() - endedAt.getTime() <= LATE_EVENT_GRACE_MS;
}

/** `section-3` -> 3 (the runner's section ids); null for anything else. */
export function sectionPositionOf(sectionId: string | undefined): number | null {
  const match = sectionId === undefined ? null : /^section-([1-9][0-9]?)$/.exec(sectionId);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** When a row written now is deleted by the retention job. */
export const retentionUntil = (now: Date, days: number): Date =>
  new Date(now.getTime() + days * 86_400_000);
