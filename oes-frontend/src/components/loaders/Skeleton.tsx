import { type CSSProperties } from 'react';

import { cn } from '@/utils/class-names';

import styles from './Skeleton.module.css';

export interface SkeletonProps {
  variant?: 'block' | 'text' | 'circle';
  /** Any CSS length; prefer token-based values such as `var(--space-16)` or percentages. */
  width?: string;
  height?: string;
  className?: string;
}

/**
 * Placeholder for loading content. Hidden from assistive tech; the surrounding region should
 * announce the busy state (e.g. aria-busy on the container).
 */
export function Skeleton({ variant = 'text', width, height, className }: SkeletonProps) {
  const style: CSSProperties = { width, height };
  return (
    <span
      className={cn(styles.skeleton, styles[variant], className)}
      style={style}
      aria-hidden="true"
    />
  );
}
