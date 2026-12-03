import { type CSSProperties, useState } from 'react';

import { cn } from '@/utils/class-names';

import styles from './ColumnChart.module.css';

export interface ColumnChartPoint {
  key: string;
  /** Axis / tooltip label, e.g. "3 Dec". */
  label: string;
  value: number;
}

export interface ColumnChartProps {
  /** Chart title; also names the data table for screen readers. */
  title: string;
  points: readonly ColumnChartPoint[];
  /** Header of the value column in the table view, e.g. "Registrations". */
  valueLabel: string;
  formatValue?: (value: number) => string;
  className?: string;
}

/**
 * Single-series column chart over time (one hue, columns anchored to the baseline). Hovering or
 * focusing the plot shows the column's exact value; a visually hidden table carries every value
 * for screen readers. Show two measures as two charts, never two scales on one.
 */
export function ColumnChart({
  title,
  points,
  valueLabel,
  formatValue = (value) => value.toLocaleString(),
  className,
}: ColumnChartProps) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((point) => point.value));
  const first = points[0];
  const last = points.at(-1);
  const shown = active === null ? null : points[active];

  return (
    <figure className={cn(styles.figure, className)}>
      <figcaption className={styles.caption}>
        <span className={styles.title}>{title}</span>
        <span className={styles.readout} aria-hidden="true">
          {shown ? `${shown.label}: ${formatValue(shown.value)}` : `Peak ${formatValue(max)}`}
        </span>
      </figcaption>
      <div className={styles.plot} aria-hidden="true" onMouseLeave={() => setActive(null)}>
        {points.map((point, index) => (
          <span
            key={point.key}
            className={cn(styles.slot, active === index && styles.active)}
            onMouseEnter={() => setActive(index)}
            title={`${point.label}: ${formatValue(point.value)}`}
          >
            <span
              className={cn(styles.column, point.value === 0 && styles.zero)}
              style={{ '--column-height': `${(point.value / max) * 100}%` } as CSSProperties}
            />
          </span>
        ))}
      </div>
      {first && last && (
        <div className={styles.axis} aria-hidden="true">
          <span>{first.label}</span>
          {last !== first && <span>{last.label}</span>}
        </div>
      )}
      <table className="srOnly">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">{valueLabel}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.key}>
              <th scope="row">{point.label}</th>
              <td>{formatValue(point.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
