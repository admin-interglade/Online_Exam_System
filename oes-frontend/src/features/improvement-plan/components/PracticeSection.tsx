import { Play } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Tag } from '@/components/common/Tag';
import { type PlanPracticeTest, type PlanStatus } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { formatScore, practiceAction } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

export interface PracticeSectionProps {
  planStatus: PlanStatus;
  tests: readonly PlanPracticeTest[];
  busyTestId: string | null;
  /** A kind message when the last start was refused (limit, not available). */
  message: string | null;
  onStart: (test: PlanPracticeTest) => void;
}

/** Practice tests of the plan. Starting one continues in the existing practice runner. */
export function PracticeSection({
  planStatus,
  tests,
  busyTestId,
  message,
  onStart,
}: PracticeSectionProps) {
  const copy = PLAN_CONTENT.practice;
  const active = planStatus === 'ACTIVE';
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      <div className={styles.stack}>
        {message && <Alert status="info">{message}</Alert>}
        {tests.length === 0 ? (
          <p className={styles.message}>{copy.empty}</p>
        ) : (
          <ul className={styles.grid}>
            {tests.map((test) => {
              const action = practiceAction(test);
              return (
                <li key={test.practiceTestId} className={styles.item}>
                  <div className={styles.headerRow}>
                    <h3 className={styles.itemTitle}>{test.title}</h3>
                    <Badge tone={test.status === 'COMPLETED' ? 'success' : 'neutral'}>
                      {copy.difficulty[test.difficulty]}
                    </Badge>
                  </div>
                  {test.topic && (
                    <div className={styles.tags}>
                      <Tag label={test.topic} />
                    </div>
                  )}
                  <p className={styles.facts}>
                    <span>{copy.questions(test.questionCount)}</span>
                    <span>{copy.minutes(test.durationMinutes)}</span>
                    <span>
                      {test.bestScore === null
                        ? copy.noBest
                        : copy.best(formatScore(test.bestScore))}
                    </span>
                    <span>{copy.attempts(test.attempts)}</span>
                  </p>
                  <div className={styles.actions}>
                    <Button
                      size="sm"
                      leadingIcon={<Play aria-hidden="true" />}
                      disabled={!active}
                      loading={busyTestId === test.practiceTestId}
                      onClick={() => {
                        onStart(test);
                      }}
                      aria-label={`${copy[action]}: ${test.title}`}
                      title={active ? undefined : copy.planNotActive}
                    >
                      {copy[action]}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
