import { type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';

import { type Tone } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './StatCard.module.css';

export interface StatCardProps {
  label: ReactNode;
  /** Already formatted. Pass real values only: never substitute 0 for a value that failed to load. */
  value: ReactNode;
  /** Secondary line, e.g. the reporting period or a breakdown. */
  hint?: ReactNode;
  icon?: ReactNode;
  /** Accent for the icon and edge. Status tones always come with a text label. */
  tone?: Tone;
  /** Emphasizes an item that needs attention (e.g. a review queue with work in it). */
  highlighted?: boolean;
  /** Makes the whole card a link (drill-down). */
  to?: string | null;
  /** Accessible name for the link, e.g. "View 12 pending payments". */
  linkLabel?: string;
  className?: string;
}

/** A single headline number with its label. Becomes a keyboard-focusable link when `to` is set. */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  highlighted = false,
  to,
  linkLabel,
  className,
}: StatCardProps) {
  const body = (
    <>
      <span className={styles.top}>
        <span className={styles.label}>{label}</span>
        {icon && (
          <span className={cn(styles.icon, styles[tone])} aria-hidden="true">
            {icon}
          </span>
        )}
      </span>
      <span className={styles.value}>{value}</span>
      {hint && <span className={styles.hint}>{hint}</span>}
      {to && <ChevronRight className={styles.chevron} aria-hidden="true" />}
    </>
  );
  const classes = cn(
    styles.card,
    highlighted && styles.highlighted,
    highlighted && styles[tone],
    className,
  );
  return to ? (
    <Link to={to} className={cn(classes, styles.link)} aria-label={linkLabel}>
      {body}
    </Link>
  ) : (
    <div className={classes}>{body}</div>
  );
}
