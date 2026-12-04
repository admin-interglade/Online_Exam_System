import { type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ChevronLeft } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';

import styles from '../Authentication.module.css';

type BackAction =
  | { label: string; to: string; onClick?: never }
  | { label: string; onClick: () => void; to?: never };

export interface AuthPageHeaderProps {
  title: string;
  description?: ReactNode;
  /** "Step 2 of 3" pill for the recovery flow. */
  step?: { current: number; total: number };
  /** Arrow link above the title (to a route, or a step change within the page). */
  back?: BackAction;
  /** Chevron beside the title linking to the home page (sign-in only). */
  backToHome?: boolean;
}

/** Heading block shared by the sign-in and recovery pages. */
export function AuthPageHeader({
  title,
  description,
  step,
  back,
  backToHome = false,
}: AuthPageHeaderProps) {
  return (
    <header className={styles.header}>
      {back?.to !== undefined && (
        <Link to={back.to} className={styles.backLink}>
          <ArrowLeft aria-hidden="true" /> {back.label}
        </Link>
      )}
      {back?.onClick && (
        <button type="button" className={styles.backLink} onClick={back.onClick}>
          <ArrowLeft aria-hidden="true" /> {back.label}
        </button>
      )}
      {step && (
        <p className={styles.step}>
          Step {step.current} of {step.total}
        </p>
      )}
      <div className={styles.titleRow}>
        {backToHome && (
          <Link to={ROUTES.HOME} className={styles.backHome} aria-label="Back to home page">
            <ChevronLeft aria-hidden="true" />
          </Link>
        )}
        <h1 className={styles.title}>{title}</h1>
      </div>
      {description && <div className={styles.lead}>{description}</div>}
    </header>
  );
}
