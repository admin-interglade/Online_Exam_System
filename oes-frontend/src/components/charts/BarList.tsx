import { type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';

import { cn } from '@/utils/class-names';

import styles from './BarList.module.css';

export interface BarListItem {
  id: string;
  label: ReactNode;
  value: number;
  /** Small text after the label, e.g. "inactive" or a city. */
  meta?: ReactNode;
  /** Drill-down destination for this row. */
  to?: string | null;
}

export interface BarListProps {
  items: readonly BarListItem[];
  /** Accessible name of the list, e.g. "Students by category". */
  'aria-label': string;
  formatValue?: (value: number) => string;
  /** Describes one row for screen readers / tooltips, e.g. (v) => `${v} students`. */
  describeValue?: (value: number) => string;
  className?: string;
}

/**
 * Ranked horizontal bars for one measure (single series, one hue). Every bar carries its label
 * and exact value as text, so the list doubles as its own table view and needs no legend.
 */
export function BarList({
  items,
  'aria-label': ariaLabel,
  formatValue = (value) => value.toLocaleString(),
  describeValue,
  className,
}: BarListProps) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul aria-label={ariaLabel} className={cn(styles.list, className)}>
      {items.map((item) => {
        const style = { '--bar-fill': `${(item.value / max) * 100}%` } as CSSProperties;
        const description = describeValue?.(item.value);
        const content = (
          <>
            <span className={styles.text}>
              <span className={styles.label}>
                {item.label}
                {item.meta && <span className={styles.meta}>{item.meta}</span>}
              </span>
              <span className={styles.value}>
                {formatValue(item.value)}
                {description && <span className="srOnly"> ({description})</span>}
              </span>
            </span>
            <span className={styles.track} aria-hidden="true">
              <span className={styles.bar} style={style} />
            </span>
          </>
        );
        return (
          <li key={item.id} title={description}>
            {item.to ? (
              <Link to={item.to} className={cn(styles.row, styles.link)}>
                {content}
              </Link>
            ) : (
              <span className={styles.row}>{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
