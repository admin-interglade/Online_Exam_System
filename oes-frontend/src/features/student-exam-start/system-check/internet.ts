import { type InternetRequirement } from '@/types/exam-eligibility';

import { type CheckDetail, type CheckOutcome } from './types';

export interface InternetMeasurement {
  /** `navigator.onLine`. */
  readonly online: boolean;
  /** Round trips in milliseconds of the tries that worked. */
  readonly latencies: readonly number[];
  /** Approximate download speed, or null when it was not measured. */
  readonly downloadMbps: number | null;
}

/** The middle value (the mean of the two middle ones for an even count). */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? 0)
      : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return value;
}

/** Megabits per second for `bytes` received in `milliseconds`. Approximate by nature. */
export function megabitsPerSecond(bytes: number, milliseconds: number): number {
  if (!Number.isFinite(bytes) || !Number.isFinite(milliseconds) || bytes <= 0) return 0;
  const seconds = Math.max(milliseconds, 1) / 1000;
  return (bytes * 8) / seconds / 1_000_000;
}

export type LatencyClass = 'PASSED' | 'WARNING' | 'FAILED';

/** Above `maxMs` fails, above `warnMs` warns. */
export function classifyLatency(latencyMs: number, warnMs: number, maxMs: number): LatencyClass {
  if (latencyMs > maxMs) return 'FAILED';
  if (latencyMs > warnMs) return 'WARNING';
  return 'PASSED';
}

const round = (value: number, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const RECONNECT = 'Check your internet connection, then run the check again.';

/** Turns what was measured into a result, using the limits the server sent. */
export function evaluateInternet(
  measurement: InternetMeasurement,
  requirement: InternetRequirement,
): CheckOutcome {
  if (!measurement.online) {
    return { status: 'FAILED', message: 'You appear to be offline.', action: RECONNECT };
  }
  const latency = median(measurement.latencies);
  if (latency === null) {
    return {
      status: 'FAILED',
      message: 'The exam server could not be reached.',
      action: RECONNECT,
    };
  }
  const latencyMs = round(latency);
  const details: Record<string, CheckDetail> = { latencyMs };
  if (measurement.downloadMbps !== null) details.downloadMbps = round(measurement.downloadMbps, 1);

  const grade = classifyLatency(latencyMs, requirement.warnLatencyMs, requirement.maxLatencyMs);
  if (grade === 'FAILED') {
    return {
      status: 'FAILED',
      message: `Your connection is too slow (${String(latencyMs)} ms; at most ${String(requirement.maxLatencyMs)} ms is allowed).`,
      action: 'Move closer to your router or use a faster connection, then run the check again.',
      details,
    };
  }
  // The speed test is approximate, so a slow result only warns.
  const minMbps = requirement.minDownloadMbps;
  const measuredMbps = measurement.downloadMbps;
  if (minMbps !== null && measuredMbps !== null && measuredMbps < minMbps) {
    return {
      status: 'WARNING',
      message: `Your download speed looks low (about ${String(round(measuredMbps, 1))} Mbps; ${String(minMbps)} Mbps is recommended).`,
      action: 'Close other apps that use the internet, then run the check again.',
      details,
    };
  }
  if (grade === 'WARNING') {
    return {
      status: 'WARNING',
      message: `Your connection is slower than recommended (${String(latencyMs)} ms).`,
      action: 'A faster connection is recommended. You can still continue.',
      details,
    };
  }
  return {
    status: 'PASSED',
    message: `Your connection is good (${String(latencyMs)} ms).`,
    action: null,
    details,
  };
}
