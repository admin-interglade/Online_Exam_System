import { Link } from 'react-router';
import {
  CalendarClock,
  CircleCheck,
  Hourglass,
  Info,
  PartyPopper,
  ShieldCheck,
} from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type ReattemptEligibility } from '@/types/reattempt';
import { formatDisplayDay as formatDate } from '@/utils/display-day';

import { REATTEMPT_CONTENT } from '../content/reattempt-content';
import { type NotEligibleKey, notEligibleKey } from '../reattempt-model';

import styles from '../Reattempt.module.css';

const ICONS = {
  COOLING_PERIOD_NOT_COMPLETED: CalendarClock,
  MAX_ATTEMPTS_REACHED: CircleCheck,
  ALREADY_QUALIFIED: PartyPopper,
  ADMIN_APPROVAL_REQUIRED: ShieldCheck,
  NO_ELIGIBLE_CYCLE: CalendarClock,
  ACTIVE_REGISTRATION_EXISTS: Hourglass,
  NO_PREVIOUS_ATTEMPT: Info,
  RESULT_NOT_PUBLISHED: Hourglass,
  UNKNOWN: Info,
} as const satisfies Record<NotEligibleKey, unknown>;

/**
 * A not-eligible answer: the server's own message, with kind supporting copy for its reason.
 * Nothing here decides eligibility; an unknown reason still shows the server's message.
 */
export function NotEligibleView({ eligibility }: { eligibility: ReattemptEligibility }) {
  const key = notEligibleKey(eligibility.reasonCode);
  const copy = REATTEMPT_CONTENT.notEligible[key];
  const eligibleFrom = eligibility.coolingPeriod?.eligibleFrom ?? null;
  // The server's message usually names the date already; add ours only when it does not.
  const showDate =
    key === 'COOLING_PERIOD_NOT_COMPLETED' &&
    eligibleFrom !== null &&
    !(eligibility.message ?? '').includes(formatDate(eligibleFrom));
  const attempts = eligibility.previousAttempts > 0 && key === 'MAX_ATTEMPTS_REACHED';

  return (
    <Card as="section" aria-label={copy.title}>
      <EmptyState
        icon={ICONS[key]}
        title={copy.title}
        description={
          <span className={styles.stack}>
            {eligibility.message && <span>{eligibility.message}</span>}
            {showDate &&
              REATTEMPT_CONTENT.notEligible.COOLING_PERIOD_NOT_COMPLETED.dated(
                formatDate(eligibleFrom),
              )}
            <span>{copy.support}</span>
            {attempts && (
              <span className={styles.muted}>
                {REATTEMPT_CONTENT.eligible.attemptsUsed(
                  eligibility.previousAttempts,
                  eligibility.maxAttempts,
                  eligibility.remainingAttempts,
                )}
              </span>
            )}
          </span>
        }
        action={
          <span className={styles.links}>
            {key === 'ALREADY_QUALIFIED' && (
              <Link to={ROUTES.STUDENT_LEVEL_2}>
                {REATTEMPT_CONTENT.notEligible.ALREADY_QUALIFIED.action}
              </Link>
            )}
            <Link to={ROUTES.STUDENT_EXAM_HISTORY}>{REATTEMPT_CONTENT.history.link}</Link>
            <Link to={ROUTES.STUDENT_IMPROVEMENT_PLAN}>{REATTEMPT_CONTENT.history.studyLink}</Link>
          </span>
        }
      />
    </Card>
  );
}
