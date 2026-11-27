import { type ReactNode } from 'react';

import { cn } from '@/utils/class-names';

import styles from './PageHeader.module.css';

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Primary page actions, right-aligned on desktop. */
  actions?: ReactNode;
  /** Usually a <Breadcrumbs /> element. */
  breadcrumbs?: ReactNode;
  className?: string;
}

/** Page title block. Each page should render exactly one, which provides its <h1>. */
export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn(styles.pageHeader, className)}>
      {breadcrumbs}
      <div className={styles.row}>
        <div className={styles.heading}>
          <h1 className={styles.title}>{title}</h1>
          {description !== undefined && <p className={styles.description}>{description}</p>}
        </div>
        {actions !== undefined && <div className={styles.actions}>{actions}</div>}
      </div>
    </header>
  );
}
