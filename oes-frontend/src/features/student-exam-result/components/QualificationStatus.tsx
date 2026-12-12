import { ArrowRight, BookOpen, RotateCcw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { STUDENT_LEVEL_PATHS } from '@/features/student-level-2/access';
import { type Qualification } from '@/types/exam-evaluation';

import { STUDENT_EXAM_RESULT_PATHS } from '../paths';
import { QUALIFICATION_META } from '../result-model';

import styles from '../StudentResult.module.css';

/** The next-level pages that exist in the app, by level code. */
const NEXT_LEVEL_PAGES: Readonly<Record<string, string>> = {
  LEVEL_2: STUDENT_LEVEL_PATHS.level2,
};

const ALERT_STATUS = {
  QUALIFIED: 'success',
  NOT_QUALIFIED: 'info',
  PENDING: 'info',
  NOT_ELIGIBLE: 'warning',
} as const;

/**
 * Qualification for the next level and what to do now. The status and the actions offered are
 * the backend's decision; an action it does not allow is not shown at all.
 */
export function QualificationStatus({ qualification }: { qualification: Qualification }) {
  const meta = QUALIFICATION_META[qualification.status];
  const nextPage = qualification.nextLevel ? NEXT_LEVEL_PAGES[qualification.nextLevel] : undefined;
  const { actions } = qualification;
  const showNextLevel = actions.viewNextLevel && nextPage !== undefined;
  const hasActions = showNextLevel || actions.improvementPlan || actions.registerReattempt;

  return (
    <Card
      as="section"
      aria-label="Qualification status"
      title="Qualification status"
      actions={
        <Badge tone={meta.tone} size="md">
          {meta.label}
        </Badge>
      }
    >
      <div className={styles.qualification}>
        <Alert
          status={ALERT_STATUS[qualification.status]}
          title={
            qualification.status === 'QUALIFIED' && qualification.nextLevelName
              ? `Qualified for ${qualification.nextLevelName}`
              : meta.label
          }
        >
          {qualification.message}
        </Alert>

        {qualification.status === 'QUALIFIED' && qualification.nextExamAvailable !== null ? (
          <p className={styles.muted}>
            {qualification.nextExamAvailable
              ? `The ${qualification.nextLevelName ?? 'next level'} exam is available to you.`
              : `The ${qualification.nextLevelName ?? 'next level'} exam is not scheduled yet.`}
          </p>
        ) : null}

        {qualification.nextSteps.length > 0 ? (
          <>
            <h3>Next steps</h3>
            <ul className={styles.steps}>
              {qualification.nextSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          </>
        ) : null}

        {hasActions ? (
          <div className={styles.actions}>
            {showNextLevel ? (
              <CtaLink to={nextPage} trailingIcon={<ArrowRight aria-hidden="true" />}>
                {`View ${qualification.nextLevelName ?? 'next level'} details`}
              </CtaLink>
            ) : null}
            {actions.improvementPlan ? (
              <CtaLink
                to={STUDENT_EXAM_RESULT_PATHS.improvementPlan}
                variant="secondary"
                leadingIcon={<BookOpen aria-hidden="true" />}
              >
                View improvement plan
              </CtaLink>
            ) : null}
            {actions.registerReattempt ? (
              <CtaLink
                to={STUDENT_EXAM_RESULT_PATHS.level1Reattempt}
                leadingIcon={<RotateCcw aria-hidden="true" />}
              >
                Register for re-attempt
              </CtaLink>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
