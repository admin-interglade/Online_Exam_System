import { Link } from 'react-router';
import { GraduationCap } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { cn } from '@/utils/class-names';

import styles from './BrandMark.module.css';

export interface BrandMarkProps {
  to: string;
  /** Shows only the icon (collapsed sidebar); the name stays available to screen readers. */
  compact?: boolean;
}

/** Application logo + name linking to the layout's home route. */
export function BrandMark({ to, compact = false }: BrandMarkProps) {
  return (
    <Link to={to} className={styles.brand}>
      <span className={styles.logo} aria-hidden="true">
        <GraduationCap />
      </span>
      <span className={cn(styles.name, compact && 'srOnly')}>{env.appName}</span>
    </Link>
  );
}
