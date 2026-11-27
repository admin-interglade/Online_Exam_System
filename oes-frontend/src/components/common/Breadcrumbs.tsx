import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';

import { cn } from '@/utils/class-names';

import styles from './Breadcrumbs.module.css';

export interface BreadcrumbItem {
  label: string;
  /** Route path. Omit for the current page (always the last item). */
  to?: string;
}

export interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  className?: string;
}

/** Location trail for nested pages. The last item is the current page. */
export function Breadcrumbs({ items, className }: BreadcrumbsProps) {
  if (items.length === 0) return null;
  const lastIndex = items.length - 1;

  return (
    <nav aria-label="Breadcrumb" className={cn(styles.breadcrumbs, className)}>
      <ol className={styles.list}>
        {items.map((item, index) => {
          const isCurrent = index === lastIndex;
          return (
            <li key={`${item.label}-${index}`} className={styles.item}>
              {isCurrent || item.to === undefined ? (
                <span
                  className={cn(styles.label, isCurrent && styles.current)}
                  aria-current={isCurrent ? 'page' : undefined}
                  title={item.label}
                >
                  {item.label}
                </span>
              ) : (
                <Link to={item.to} className={cn(styles.label, styles.link)} title={item.label}>
                  {item.label}
                </Link>
              )}
              {!isCurrent && <ChevronRight className={styles.separator} aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
