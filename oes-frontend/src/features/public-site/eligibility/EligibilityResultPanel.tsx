import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import {
  ArrowRight,
  BadgeCheck,
  CircleHelp,
  CircleSlash,
  ClipboardList,
  type LucideIcon,
  PencilLine,
} from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Spinner } from '@/components/loaders/Spinner';
import { type ApiError } from '@/services/api/api-error';
import { type EligibilityOutcome, type EligibilityResult } from '@/types/public-site';
import { cn } from '@/utils/class-names';

import styles from './EligibilityChecker.module.css';

const OUTCOME_META: Record<EligibilityOutcome, { title: string; icon: LucideIcon; tone: string }> =
  {
    eligible: { title: "You're eligible", icon: BadgeCheck, tone: 'success' },
    'not-eligible': {
      title: 'Not eligible with these details',
      icon: CircleSlash,
      tone: 'warning',
    },
    'no-category': { title: 'No matching category', icon: CircleHelp, tone: 'info' },
  };

export interface EligibilityResultPanelProps {
  result: EligibilityResult | undefined;
  error: ApiError | null;
  isPending: boolean;
  /** The visitor changed their details after this result was produced. */
  isStale: boolean;
  examId: string | null;
  onEditDetails: () => void;
}

/** Shows the backend's eligibility decision exactly as returned; nothing is derived here. */
export function EligibilityResultPanel(props: EligibilityResultPanelProps) {
  return (
    <div className={styles.resultRegion}>
      <ResultBody {...props} />
    </div>
  );
}

function ResultBody({
  result,
  error,
  isPending,
  isStale,
  examId,
  onEditDetails,
}: EligibilityResultPanelProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Move focus to a fresh result so keyboard and screen reader users land on it.
  useEffect(() => {
    if (result) headingRef.current?.focus();
  }, [result]);

  if (isPending) {
    return (
      <div role="status" className={cn(styles.result, styles.placeholder)} aria-busy="true">
        <Spinner size="lg" label={null} />
        <p className={styles.placeholderText}>Checking your eligibility…</p>
      </div>
    );
  }

  if (error) {
    const isInputProblem = error.kind === 'validation';
    return (
      <Alert
        status="error"
        title={
          isInputProblem
            ? "We couldn't check eligibility with these details"
            : "We couldn't check your eligibility"
        }
      >
        {isInputProblem
          ? 'Please make sure your date of birth is correct and that your grade is supported for the selected exam, then check again.'
          : error.userMessage}
      </Alert>
    );
  }

  if (!result) {
    return (
      <div className={cn(styles.result, styles.placeholder)}>
        <span className={styles.placeholderIcon} aria-hidden="true">
          <ClipboardList />
        </span>
        <p className={styles.placeholderTitle}>Your result will appear here</p>
        <p className={styles.placeholderText}>
          Enter your details to find the category you compete in.
        </p>
      </div>
    );
  }

  const meta = OUTCOME_META[result.outcome];
  const Icon = meta.icon;
  const registerHref = examId
    ? `${ROUTES.REGISTER}?${new URLSearchParams({ exam: examId }).toString()}`
    : ROUTES.REGISTER;

  return (
    <article className={cn(styles.result, styles[meta.tone], isStale && styles.stale)}>
      {isStale && (
        <p className={styles.staleNote}>
          Your details have changed since this result. Check again to update it.
        </p>
      )}
      <div className={styles.resultHeader}>
        <span className={styles.resultIcon} aria-hidden="true">
          <Icon />
        </span>
        <h2 ref={headingRef} tabIndex={-1} className={styles.resultTitle}>
          {meta.title}
        </h2>
      </div>

      {result.category && (
        <div className={styles.category}>
          <p className={styles.categoryLabel}>Your category</p>
          <p className={styles.categoryName}>{result.category.name}</p>
          {result.category.description && (
            <p className={styles.categoryDescription}>{result.category.description}</p>
          )}
        </div>
      )}

      <p className={styles.explanation}>{result.explanation}</p>

      {result.nextSteps.length > 0 && (
        <div className={styles.nextSteps}>
          <h3 className={styles.nextStepsTitle}>Next steps</h3>
          <ol className={styles.stepList}>
            {result.nextSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}

      <div className={styles.resultActions}>
        {result.canRegister && !isStale && (
          <CtaLink to={registerHref} trailingIcon={<ArrowRight />}>
            Register now
          </CtaLink>
        )}
        <Button
          variant="secondary"
          leadingIcon={<PencilLine aria-hidden="true" />}
          onClick={onEditDetails}
        >
          Edit details
        </Button>
        <Link to={ROUTES.EXAM_CALENDAR} className={styles.calendarLink}>
          View exam calendar
        </Link>
      </div>
    </article>
  );
}
