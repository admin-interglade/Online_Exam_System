import type { MetricsRecorder } from '../../observability/metrics.js';

import { CLIENT_BUCKET_BOUNDS_MS, type ClientMetric } from './telemetry.schemas.js';

/** A path segment that is an identifier becomes `:id`, so a route label never carries one. */
const ID_SEGMENT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4,})$/i;

export function normalizeRoute(route: string): string {
  return (route.split('?', 1)[0] ?? '')
    .split('/')
    .map((segment) => (ID_SEGMENT.test(segment) ? ':id' : segment))
    .join('/');
}

/** `404` becomes `4xx`: duration series are per status class, errors keep the exact code. */
export function statusClassOf(status: string): string {
  return /^\dxx$/.test(status) ? status : `${status[0]}xx`;
}

/**
 * A value that stands for the samples of a bucket: the middle of its range (the lower edge of
 * the first bucket is 0; the overflow bucket stands at 1.5 times the last bound).
 */
function representative(index: number): number {
  const bounds = CLIENT_BUCKET_BOUNDS_MS;
  const upper = bounds[index];
  if (upper === undefined) return (bounds[bounds.length - 1] ?? 10_000) * 1.5;
  const lower = index === 0 ? 0 : (bounds[index - 1] ?? 0);
  return (lower + upper) / 2;
}

/** Most synthetic observations one request may create (a bound on the CPU an upload can use). */
const MAX_OBSERVATIONS_PER_REQUEST = 10_000;

/**
 * Turns the browser's aggregated timings into `frontend_*` metrics. Counters add `count`. For a
 * histogram the browser sends the number of samples per bucket, and each sample is recorded at the
 * middle of its bucket: bucket counts (so percentiles) are exact to the bucket, the `_sum` is an
 * approximation. Labels are re-normalized here (route templates, status classes), whatever the
 * client sent.
 */
export function ingestClientMetrics(
  metrics: MetricsRecorder,
  items: readonly ClientMetric[],
): number {
  let budget = MAX_OBSERVATIONS_PER_REQUEST;
  let accepted = 0;
  for (const item of items) {
    const labels: Record<string, string> = {};
    if (item.labels?.operation) labels.operation = item.labels.operation;
    if (item.labels?.route) labels.route = normalizeRoute(item.labels.route);
    if (item.labels?.method) labels.method = item.labels.method;
    if (item.labels?.level) labels.level = item.labels.level;
    if (item.labels?.status) {
      labels.status =
        item.name === 'frontend_api_error_total'
          ? item.labels.status
          : statusClassOf(item.labels.status);
    }
    if (item.buckets === undefined) {
      if (item.count > 0) metrics.increment(item.name, labels, item.count);
      accepted += 1;
      continue;
    }
    item.buckets.forEach((samples, index) => {
      const n = Math.min(samples, budget);
      budget -= n;
      for (let i = 0; i < n; i += 1) metrics.observe(item.name, representative(index), labels);
    });
    accepted += 1;
  }
  return accepted;
}
