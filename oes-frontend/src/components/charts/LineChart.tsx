import { useId, useState } from 'react';

import { cn } from '@/utils/class-names';

import styles from './LineChart.module.css';

export interface LineChartPoint {
  key: string;
  /** Short label for the axis and the table, e.g. "29 Oct 2026". */
  label: string;
  value: number;
  /** Longer text for the readout and the point's accessible name, e.g. the date and time. */
  detail?: string;
}

export interface LineChartProps {
  /** Chart title; also names the data table for screen readers. */
  title: string;
  /** In the order to draw (left to right); the chart never re-sorts them. */
  points: readonly LineChartPoint[];
  /** Header of the value column in the table, e.g. "Score". */
  valueLabel: string;
  /** Header of the first table column. */
  categoryLabel?: string;
  formatValue: (value: number) => string;
  /** The scale's ends. Defaults to a percentage, 0 to 100. */
  min?: number;
  max?: number;
  className?: string;
}

const WIDTH = 600;
const HEIGHT = 220;
const PAD = { left: 40, right: 16, top: 12, bottom: 28 } as const;
const PLOT_W = WIDTH - PAD.left - PAD.right;
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;

/**
 * A single-series line chart in inline SVG (no chart library). Points are spaced evenly in the
 * order given. Hovering, focusing or tapping a point shows its exact value in the caption; every
 * point is a keyboard-focusable control with a text name, and the same data is a table that
 * screen readers always have and anyone can open with the toggle, so no value is only visual.
 */
export function LineChart({
  title,
  points,
  valueLabel,
  categoryLabel = 'Date',
  formatValue,
  min = 0,
  max = 100,
  className,
}: LineChartProps) {
  const tableId = useId();
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const span = max - min || 1;
  const x = (index: number) =>
    PAD.left + (points.length === 1 ? PLOT_W / 2 : (index / (points.length - 1)) * PLOT_W);
  const y = (value: number) =>
    PAD.top + PLOT_H - ((Math.min(max, Math.max(min, value)) - min) / span) * PLOT_H;
  const path = points
    .map(
      (point, index) => `${index === 0 ? 'M' : 'L'}${String(x(index))},${String(y(point.value))}`,
    )
    .join(' ');
  const grid = [min, min + span / 2, max];
  const first = points[0];
  const last = points.at(-1);
  const shown = active === null ? null : points[active];

  return (
    <figure className={cn(styles.figure, className)}>
      <figcaption className={styles.caption}>
        <span className={styles.title}>{title}</span>
        <span className={styles.readout} aria-live="polite">
          {shown
            ? `${shown.detail ?? shown.label}: ${formatValue(shown.value)}`
            : 'Select a point to see its value'}
        </span>
      </figcaption>

      <svg
        className={styles.svg}
        viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
        role="group"
        aria-label={`${title}. ${String(points.length)} points.`}
      >
        {grid.map((value) => (
          <g key={value}>
            <line
              className={styles.grid}
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(value)}
              y2={y(value)}
            />
            <text
              className={styles.tick}
              x={PAD.left - 6}
              y={y(value)}
              textAnchor="end"
              dominantBaseline="middle"
            >
              {formatValue(value)}
            </text>
          </g>
        ))}
        <path className={styles.line} d={path} fill="none" />
        {points.map((point, index) => (
          <circle
            key={point.key}
            className={cn(styles.point, active === index && styles.pointActive)}
            cx={x(index)}
            cy={y(point.value)}
            r={active === index ? 6 : 4}
            tabIndex={0}
            role="img"
            aria-label={`${point.detail ?? point.label}: ${formatValue(point.value)}`}
            onMouseEnter={() => {
              setActive(index);
            }}
            onMouseLeave={() => {
              setActive(null);
            }}
            onFocus={() => {
              setActive(index);
            }}
            onBlur={() => {
              setActive(null);
            }}
            onClick={() => {
              setActive(index);
            }}
          />
        ))}
        {first && (
          <text
            className={styles.tick}
            x={x(0)}
            y={HEIGHT - 8}
            textAnchor={last === first ? 'middle' : 'start'}
          >
            {first.label}
          </text>
        )}
        {last && last !== first && (
          <text className={styles.tick} x={x(points.length - 1)} y={HEIGHT - 8} textAnchor="end">
            {last.label}
          </text>
        )}
      </svg>

      <button
        type="button"
        className={styles.toggle}
        aria-expanded={showTable}
        aria-controls={tableId}
        onClick={() => {
          setShowTable((current) => !current);
        }}
      >
        {showTable ? 'Hide data table' : 'Show data table'}
      </button>
      <div id={tableId} className={cn(!showTable && 'srOnly', styles.tableWrap)}>
        <table className={styles.table}>
          <caption className="srOnly">{title}</caption>
          <thead>
            <tr>
              <th scope="col">{categoryLabel}</th>
              <th scope="col">{valueLabel}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.key}>
                <th scope="row">{point.detail ?? point.label}</th>
                <td>{formatValue(point.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
