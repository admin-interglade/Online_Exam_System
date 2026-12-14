import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

import {
  type AliasTarget,
  LEGACY_ALIASES,
  METRIC_CATALOG,
  type MetricDefinition,
  MS_BUCKETS,
} from './metric-catalog.js';
import type { MetricLabels, MetricsRecorder } from './metrics.js';

/** A label value that looks like an identifier is never a legitimate label (cardinality guard). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_NUMBER = /^\d{9,}$/;
const MAX_LABEL_LENGTH = 80;
const MAX_SERIES_PER_METRIC = 2_000;

/** Replaces id-like or oversized values, so a bug can never mint a series per user or attempt. */
export function cleanLabelValue(value: string): string {
  if (value.length > MAX_LABEL_LENGTH) return 'invalid';
  if (UUID.test(value) || LONG_NUMBER.test(value)) return 'invalid';
  return value;
}

interface EntryBase {
  readonly def: Pick<MetricDefinition, 'type' | 'labels'>;
  /** Distinct label sets seen: a hard ceiling on series, a safety net behind the label allow-list. */
  readonly series: Set<string>;
}

type Entry =
  | (EntryBase & { readonly type: 'counter'; readonly handle: Counter })
  | (EntryBase & { readonly type: 'gauge'; readonly handle: Gauge })
  | (EntryBase & { readonly type: 'histogram'; readonly handle: Histogram });

export interface PrometheusOptions {
  readonly service: string;
  readonly environment: string;
  /** Node process metrics: CPU, memory, event loop lag, GC, handles. Off in tests. */
  readonly defaultMetrics?: boolean;
}

export type Collector = () => void | Promise<void>;

/**
 * `MetricsRecorder` backed by prom-client (docs/apm-tracing-metrics-api.md). The catalog is the
 * allow-list: each metric accepts only its declared labels, every value is checked for id-like
 * content, and recording never throws into the caller. Legacy `oes_*` names are accepted: they
 * feed the contract metric of the same meaning and are also kept under their own name.
 */
export class PrometheusMetricsRecorder implements MetricsRecorder {
  readonly registry = new Registry();
  private readonly entries = new Map<string, Entry>();
  private readonly collectors: Collector[] = [];
  /** Names refused because they would be a second definition of something else. */
  private droppedLabels = 0;

  constructor(options: PrometheusOptions) {
    this.registry.setDefaultLabels({ service: options.service, environment: options.environment });
    if (options.defaultMetrics !== false) collectDefaultMetrics({ register: this.registry });
    for (const def of METRIC_CATALOG) this.define(def);
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  /** Series dropped because a label was not declared for the metric (visible to tests). */
  get droppedLabelCount(): number {
    return this.droppedLabels;
  }

  /** Gauges that are computed when scraped (active sessions, Redis INFO). Failures are ignored. */
  addCollector(collector: Collector): void {
    this.collectors.push(collector);
  }

  /** The Prometheus text exposition. Collectors run first, each guarded against failure. */
  async render(): Promise<string> {
    await Promise.all(
      this.collectors.map(async (collector) => {
        try {
          await collector();
        } catch {
          // A failing collector leaves its gauges at the last value; the scrape still succeeds.
        }
      }),
    );
    return this.registry.metrics();
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  increment(name: string, labels?: MetricLabels, value = 1): void {
    this.record(name, 'counter', value, labels);
  }

  observe(name: string, value: number, labels?: MetricLabels): void {
    this.record(name, 'histogram', value, labels);
  }

  gauge(name: string, value: number, labels?: MetricLabels): void {
    this.record(name, 'gauge', value, labels);
  }

  // --- internals -------------------------------------------------------------------------------

  private define(def: MetricDefinition): Entry {
    const base = { name: def.name, help: def.help, labelNames: [...def.labels] };
    const registers = [this.registry];
    const series = new Set<string>();
    let entry: Entry;
    if (def.type === 'counter') {
      entry = { type: 'counter', def, series, handle: new Counter({ ...base, registers }) };
    } else if (def.type === 'gauge') {
      entry = { type: 'gauge', def, series, handle: new Gauge({ ...base, registers }) };
    } else {
      entry = {
        type: 'histogram',
        def,
        series,
        handle: new Histogram({ ...base, buckets: [...(def.buckets ?? MS_BUCKETS)], registers }),
      };
    }
    this.entries.set(def.name, entry);
    return entry;
  }

  private record(
    name: string,
    kind: 'counter' | 'gauge' | 'histogram',
    value: number,
    labels: MetricLabels | undefined,
  ): void {
    try {
      if (!Number.isFinite(value)) return;
      const alias = LEGACY_ALIASES[name];
      if (alias) {
        for (const target of alias(labels ?? {})) this.feed(target, kind, value);
      }
      let entry = this.entries.get(name);
      if (!entry) {
        // A name outside the catalog (a legacy `oes_*` metric): created on first use with the
        // labels of that first call, so later calls cannot add labels.
        entry = this.define({
          name,
          type: kind,
          help: `${name} (legacy)`,
          labels: Object.keys(labels ?? {}),
        });
      }
      this.apply(entry, kind, value, labels);
    } catch {
      // Metrics never interrupt an exam operation.
    }
  }

  private feed(target: AliasTarget, kind: 'counter' | 'gauge' | 'histogram', value: number): void {
    const entry = this.entries.get(target.name);
    if (!entry) return;
    this.apply(entry, kind, value * (target.scale ?? 1), target.labels);
  }

  private apply(
    entry: Entry,
    kind: 'counter' | 'gauge' | 'histogram',
    value: number,
    labels: MetricLabels | undefined,
  ): void {
    if (entry.type !== kind) return;
    const clean: Record<string, string> = {};
    for (const [key, raw] of Object.entries(labels ?? {})) {
      if (!entry.def.labels.includes(key)) {
        this.droppedLabels += 1;
        continue;
      }
      clean[key] = cleanLabelValue(raw);
    }
    const identity = entry.def.labels.map((label) => clean[label] ?? '').join('\u0000');
    if (!entry.series.has(identity)) {
      if (entry.series.size >= MAX_SERIES_PER_METRIC) return;
      entry.series.add(identity);
    }
    if (entry.type === 'counter') entry.handle.inc(clean, Math.max(0, value));
    else if (entry.type === 'gauge') entry.handle.set(clean, value);
    else entry.handle.observe(clean, value);
  }
}
