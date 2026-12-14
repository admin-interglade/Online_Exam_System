import { Link } from 'react-router';
import { CalendarClock, PartyPopper, SearchX } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { type NotAvailableReason } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';

/** The friendly panel for a student who has no plan, by the server's reason. */
export function UnavailablePanel({ reason }: { reason: NotAvailableReason | null }) {
  if (reason === 'QUALIFIED') {
    const copy = PLAN_CONTENT.qualified;
    return (
      <EmptyState
        icon={PartyPopper}
        title={copy.title}
        description={copy.message}
        action={<Link to={ROUTES.STUDENT_LEVEL_2}>{copy.action}</Link>}
      />
    );
  }
  const copy = reason === 'NOT_LEVEL_1' ? PLAN_CONTENT.notLevelOne : PLAN_CONTENT.notYet;
  return <EmptyState icon={CalendarClock} title={copy.title} description={copy.message} />;
}

/** The plan asked for by `?planId=` does not exist for this student. */
export function PlanNotFoundPanel() {
  const copy = PLAN_CONTENT.planNotFound;
  return (
    <EmptyState
      icon={SearchX}
      title={copy.title}
      description={copy.message}
      action={<Link to={ROUTES.STUDENT_IMPROVEMENT_PLAN}>{copy.action}</Link>}
    />
  );
}

export function PlanLoadError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <ErrorState
      title={PLAN_CONTENT.loadError.title}
      message={PLAN_CONTENT.loadError.message}
      onRetry={onRetry}
      retrying={retrying}
    />
  );
}
