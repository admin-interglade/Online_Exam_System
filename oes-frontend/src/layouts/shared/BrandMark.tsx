import { Link } from 'react-router';

import { env } from '@/app/configuration/env';
import logoUrl from '@/assets/illustrations/logo design exam.svg';
import { cn } from '@/utils/class-names';

import styles from './BrandMark.module.css';

export interface BrandMarkProps {
  to: string;
  /** Shows only the icon (collapsed sidebar); the name stays available to screen readers. */
  compact?: boolean;
}

/** Application logo + name linking to the layout's home route (top left of every navbar). */
export function BrandMark({ to, compact = false }: BrandMarkProps) {
  return (
    <Link to={to} className={styles.brand}>
      {/* Decorative: the application name next to it (or for screen readers) names the link. */}
      <img className={styles.logo} src={logoUrl} alt="" width={40} height={40} />
      <span className={cn(styles.name, compact && 'srOnly')}>{env.appName}</span>
    </Link>
  );
}
