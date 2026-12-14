/**
 * In-memory aggregation of browser performance samples (backend docs/apm-tracing-metrics-api.md,
 * decision 8). Only counts, sums and histogram buckets are kept, under low-cardinality labels from
 * a fixed allow-list: never question text, answers, tokens, payment data, snapshots, or user,
 * exam or attempt ids. The aggregates are shipped to `POST /client-telemetry`.
 */

export const METRIC_NAMES = [
  'frontend_page_load_duration_ms',
  'frontend_web_vital_ms',
  'frontend_route_change_duration_ms',
  'frontend_api_request_duration_ms',
  'frontend_api_error_total',
  'frontend_js_error_total',
  'frontend_exam_operation_duration_ms',
] as const;

export type MetricName = (typeof METRIC_NAMES)[number];

/** Counters have no duration: they only count (the server adds `count` to the counter). */
const COUNTER_NAMES: ReadonlySet<string> = new Set<MetricName>([
  'frontend_api_error_total',
  'frontend_js_error_total',
]);

export const ALLOWED_LABELS = ['operation', 'route', 'method', 'status', 'level'] as const;
export type MetricLabel = (typeof ALLOWED_LABELS)[number];
export type MetricLabels = Partial<Record<MetricLabel, string>>;

/** Upper bounds (ms) of the histogram buckets; one more count holds everything above the last. */
export const BUCKET_BOUNDS_MS: readonly number[] = [50, 100, 250, 500, 1000, 2500, 5000, 10000];

const MAX_LABEL_LENGTH = 80;
const MAX_SERIES = 150;
/** Label values that are safe to send: route templates, enums, status codes. */
const SAFE_LABEL_VALUE = /^[A-Za-z0-9_./:\-*]+$/;
/** A label value that looks like an identifier is replaced, whatever the caller meant. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LONG_TOKEN = /[A-Za-z0-9_-]{24,}/;

export function safeLabelValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > MAX_LABEL_LENGTH) return undefined;
  if (!SAFE_LABEL_VALUE.test(trimmed)) return undefined;
  if (UUID.test(trimmed) || LONG_TOKEN.test(trimmed)) return undefined;
  return trimmed;
}

/** Keeps allow-listed labels with safe values; drops everything else. */
export function cleanLabels(labels: Record<string, string | undefined> | undefined): MetricLabels {
  const out: MetricLabels = {};
  if (!labels) return out;
  for (const key of ALLOWED_LABELS) {
    const value = safeLabelValue(labels[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

interface Series {
  name: MetricName;
  labels: MetricLabels;
  count: number;
  sum: number;
  buckets: number[];
}

export interface WireMetric {
  name: MetricName;
  labels?: MetricLabels;
  /** Number of samples (for a counter: the increase). */
  count: number;
  /** Sum of the durations in ms (histograms only). */
  sum?: number;
  /** Samples per bucket: `BUCKET_BOUNDS_MS.length + 1` numbers (histograms only). */
  buckets?: number[];
}

function seriesKey(name: string, labels: MetricLabels): string {
  return `${name}|${ALLOWED_LABELS.map((label) => labels[label] ?? '').join('|')}`;
}

export class MetricsAggregator {
  private series = new Map<string, Series>();

  /** Samples dropped because the series limit was reached (the next flush starts clean). */
  dropped = 0;

  record(name: MetricName, durationMs: number, labels?: Record<string, string | undefined>): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const entry = this.entry(name, cleanLabels(labels));
    if (!entry) return;
    entry.count += 1;
    entry.sum += Math.round(durationMs * 100) / 100;
    let index = BUCKET_BOUNDS_MS.findIndex((bound) => durationMs <= bound);
    if (index === -1) index = BUCKET_BOUNDS_MS.length;
    entry.buckets[index] = (entry.buckets[index] ?? 0) + 1;
  }

  increment(name: MetricName, labels?: Record<string, string | undefined>): void {
    const entry = this.entry(name, cleanLabels(labels));
    if (entry) entry.count += 1;
  }

  get size(): number {
    return this.series.size;
  }

  get isEmpty(): boolean {
    return this.series.size === 0;
  }

  /** Takes everything recorded so far and starts again. */
  drain(): WireMetric[] {
    const out: WireMetric[] = [];
    for (const entry of this.series.values()) {
      const wire: WireMetric = { name: entry.name, count: entry.count };
      if (Object.keys(entry.labels).length > 0) wire.labels = entry.labels;
      if (!COUNTER_NAMES.has(entry.name)) {
        wire.sum = Math.round(entry.sum * 100) / 100;
        wire.buckets = entry.buckets;
      }
      out.push(wire);
    }
    this.series = new Map();
    this.dropped = 0;
    return out;
  }

  private entry(name: MetricName, labels: MetricLabels): Series | null {
    const key = seriesKey(name, labels);
    let entry = this.series.get(key);
    if (!entry) {
      if (this.series.size >= MAX_SERIES) {
        this.dropped += 1;
        return null;
      }
      entry = {
        name,
        labels,
        count: 0,
        sum: 0,
        buckets: new Array<number>(BUCKET_BOUNDS_MS.length + 1).fill(0),
      };
      this.series.set(key, entry);
    }
    return entry;
  }
}

/** Splits metrics into request bodies under the server's limits (16 KB, 50 metrics). */
export function toRequestBodies(
  metrics: readonly WireMetric[],
  maxChars = 15_000,
  maxMetrics = 50,
): string[] {
  const bodies: string[] = [];
  let batch: WireMetric[] = [];
  let size = 0;
  const emit = () => {
    if (batch.length > 0) bodies.push(JSON.stringify({ metrics: batch }));
    batch = [];
    size = 0;
  };
  for (const metric of metrics) {
    const text = JSON.stringify(metric);
    if (text.length > maxChars - 50) continue;
    if (batch.length >= maxMetrics || size + text.length + 20 > maxChars) emit();
    batch.push(metric);
    size += text.length + 1;
  }
  emit();
  return bodies;
}
