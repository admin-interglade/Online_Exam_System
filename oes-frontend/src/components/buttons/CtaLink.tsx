import { type ReactNode } from 'react';
import { Link } from 'react-router';

import { cn } from '@/utils/class-names';

import styles from './CtaLink.module.css';

export interface CtaLinkProps {
  to: string;
  variant?: 'primary' | 'secondary';
  trailingIcon?: ReactNode;
  children: ReactNode;
}

/** Large pill-shaped call-to-action link. Navigation, so it is a link rather than a button. */
export function CtaLink({ to, variant = 'primary', trailingIcon, children }: CtaLinkProps) {
  return (
    <Link to={to} className={cn(styles.cta, styles[variant])}>
      {children}
      {trailingIcon && (
        <span className={styles.icon} aria-hidden="true">
          {trailingIcon}
        </span>
      )}
    </Link>
  );
}
