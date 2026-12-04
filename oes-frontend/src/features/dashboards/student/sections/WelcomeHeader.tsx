import { type DashboardLevel } from '@/types/student-dashboard';
import { cn } from '@/utils/class-names';

import { WELCOME } from '../content/dashboard-content';
import { firstName, QUALIFICATION_LABELS } from '../student-dashboard-model';

import styles from '../StudentDashboard.module.css';

export interface WelcomeHeaderProps {
  displayName: string | null;
  /** Null while loading or when the backend has no level for the student. */
  level?: DashboardLevel | null;
}

/** Greeting, plus the student's level and qualification chips when the backend reports them. */
export function WelcomeHeader({ displayName, level }: WelcomeHeaderProps) {
  const qualification = level?.qualification
    ? QUALIFICATION_LABELS[level.qualification.status]
    : null;

  return (
    <header className={styles.welcome}>
      <div className={styles.welcomeCopy}>
        <p className={styles.eyebrow}>{WELCOME.eyebrow}</p>
        <h1 className={styles.welcomeTitle}>
          {displayName ? `Welcome back, ${firstName(displayName)}!` : 'Welcome back!'}{' '}
          <span aria-hidden="true">👋</span>
        </h1>
        <p className={styles.welcomeSubtitle}>{WELCOME.subtitle}</p>
      </div>
      {level !== undefined && (
        <ul className={styles.chips} aria-label="Your level">
          <li className={styles.chip}>
            {level?.current ? `Current level: ${level.current.name}` : 'No level assigned yet'}
          </li>
          {level?.current && (
            <li
              className={cn(
                styles.chip,
                qualification?.tone === 'success' && styles.chipSuccess,
                qualification?.tone === 'error' && styles.chipError,
              )}
              title={qualification?.description}
            >
              {qualification ? qualification.label : 'No result yet'}
            </li>
          )}
        </ul>
      )}
    </header>
  );
}
