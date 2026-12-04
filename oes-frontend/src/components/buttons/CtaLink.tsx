import { type ReactNode } from 'react';
import { Link } from 'react-router';

import { cn } from '@/utils/class-names';

import styles from './CtaLink.module.css';

export interface CtaLinkProps {
  to: string;
  /** `amber`: the warm "play" CTA of the competition landing page. */
  variant?: 'primary' | 'secondary' | 'amber';
  /** `md`: a smaller pill for headers and inline links. */
  size?: 'md' | 'lg';
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  children: ReactNode;
}

/** Large pill-shaped call-to-action link. Navigation, so it is a link rather than a button. */
export function CtaLink({
  to,
  variant = 'primary',
  size = 'lg',
  leadingIcon,
  trailingIcon,
  children,
}: CtaLinkProps) {
  return (
    <Link to={to} className={cn(styles.cta, styles[variant], size === 'md' && styles.md)}>
      {leadingIcon && (
        <span className={styles.leading} aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      {children}
      {trailingIcon && (
        <span className={styles.icon} aria-hidden="true">
          {trailingIcon}
        </span>
      )}
    </Link>
  );
}
