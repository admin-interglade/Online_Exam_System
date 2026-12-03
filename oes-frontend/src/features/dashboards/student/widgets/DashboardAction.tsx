import { useId } from 'react';
import { type ReactNode } from 'react';

import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';

import styles from '../StudentDashboard.module.css';

export interface DashboardActionProps {
  /** In-app destination; null while the target screen does not exist yet. */
  to: string | null;
  icon?: ReactNode;
  /** Shown under the disabled button while `to` is null. */
  unavailableNote: string;
  children: ReactNode;
}

/**
 * A primary dashboard action (Pay Now, Start Exam). Renders a link to the existing screen, or,
 * until that screen exists, a disabled button that says why, never a link to a missing page.
 */
export function DashboardAction({ to, icon, unavailableNote, children }: DashboardActionProps) {
  const noteId = useId();
  if (to) {
    return (
      <CtaLink to={to} trailingIcon={icon}>
        {children}
      </CtaLink>
    );
  }
  return (
    <div className={styles.action}>
      <Button disabled leadingIcon={icon} aria-describedby={noteId}>
        {children}
      </Button>
      <p id={noteId} className={styles.note}>
        {unavailableNote}
      </p>
    </div>
  );
}
