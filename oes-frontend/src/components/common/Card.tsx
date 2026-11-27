import { type ComponentPropsWithRef, type ReactNode } from 'react';

import { cn } from '@/utils/class-names';

import styles from './Card.module.css';

export interface CardProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
  as?: 'div' | 'section' | 'article';
  title?: ReactNode;
  description?: ReactNode;
  /** Right-aligned header content, e.g. a menu or button. */
  actions?: ReactNode;
  footer?: ReactNode;
  /** Removes body padding, e.g. for an edge-to-edge table. */
  flush?: boolean;
}

/** Token-styled surface with optional header and footer. */
export function Card({
  as: Element = 'div',
  title,
  description,
  actions,
  footer,
  flush = false,
  className,
  children,
  ...rest
}: CardProps) {
  const hasHeader = title !== undefined || description !== undefined || actions !== undefined;
  return (
    <Element {...rest} className={cn(styles.card, className)}>
      {hasHeader && (
        <header className={styles.header}>
          <div className={styles.heading}>
            {title !== undefined && <h2 className={styles.title}>{title}</h2>}
            {description !== undefined && <p className={styles.description}>{description}</p>}
          </div>
          {actions !== undefined && <div className={styles.actions}>{actions}</div>}
        </header>
      )}
      <div className={cn(styles.body, flush && styles.flush)}>{children}</div>
      {footer !== undefined && <footer className={styles.footer}>{footer}</footer>}
    </Element>
  );
}
