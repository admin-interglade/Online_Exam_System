import type { Registry } from 'prom-client';

import type { MetricsRecorder } from '../../observability/metrics.js';

/**
 * Reads this process's own Prometheus registry (the dashboard and the readiness checks show what
 * this instance measured; the fleet view is the Prometheus dashboards). Returns nothing when the
 * recorder is the no-op one (metrics off, or tests).
 */
export interface MetricSample {
  readonly name: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly value: number;
}

function registryOf(metrics: MetricsRecorder): Registry | null {
  const candidate = (metrics as { registry?: Registry }).registry;
  return candidate && typeof candidate.getSingleMetric === 'function' ? candidate : null;
}

export async function readMetric(metrics: MetricsRecorder, name: string): Promise<MetricSample[]> {
  const registry = registryOf(metrics);
  const metric = registry?.getSingleMetric(name);
  if (!metric) return [];
  try {
    const data = await metric.get();
    return data.values.map((item) => ({
      name: (item as { metricName?: string }).metricName ?? name,
      labels: Object.fromEntries(
        Object.entries(item.labels).map(([key, value]) => [key, String(value)]),
      ),
      value: item.value,
    }));
  } catch {
    return [];
  }
}

export async function sumMetric(
  metrics: MetricsRecorder,
  name: string,
  where?: (labels: Readonly<Record<string, string>>) => boolean,
): Promise<number> {
  const samples = await readMetric(metrics, name);
  return samples.reduce(
    (total, sample) =>
      sample.name === name && (!where || where(sample.labels)) ? total + sample.value : total,
    0,
  );
}

export function hasRegistry(metrics: MetricsRecorder): boolean {
  return registryOf(metrics) !== null;
}
