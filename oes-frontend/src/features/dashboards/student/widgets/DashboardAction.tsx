import { useId } from 'react';
import { type ReactNode } from 'react';

import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { cn } from '@/utils/class-names';

import styles from '../StudentDashboard.module.css';

export interface DashboardActionProps {
  /** In-app destination; null while the target screen does not exist yet. */
  to: string | null;
  icon?: ReactNode;
  /** `amber`: the warm competition CTA used on the violet banners. */
  variant?: 'primary' | 'amber';
  /** Shown under the disabled button while `to` is null. */
  unavailableNote: string;
  className?: string;
  children: ReactNode;
}

/**
 * A primary dashboard action (Pay Now, Start Exam). Renders a link to the existing screen, or,
 * until that screen exists, a disabled button that says why, never a link to a missing page.
 */
export function DashboardAction({
  to,
  icon,
  variant = 'primary',
  unavailableNote,
  className,
  children,
}: DashboardActionProps) {
  const noteId = useId();
  if (to) {
    return (
      <div className={cn(styles.action, className)}>
        <CtaLink to={to} variant={variant} trailingIcon={icon}>
          {children}
        </CtaLink>
      </div>
    );
  }
  return (
    <div className={cn(styles.action, className)}>
      <Button
        disabled
        size="lg"
        leadingIcon={icon}
        aria-describedby={noteId}
        className={cn(styles.unavailable, variant === 'amber' && styles.unavailableAmber)}
      >
        {children}
      </Button>
      <p id={noteId} className={styles.note}>
        {unavailableNote}
      </p>
    </div>
  );
}
