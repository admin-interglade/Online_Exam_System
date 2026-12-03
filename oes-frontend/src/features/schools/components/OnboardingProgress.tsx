import { type ReactNode } from 'react';
import { CheckCircle2, Circle, CircleAlert, CircleMinus, LoaderCircle } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { cn } from '@/utils/class-names';

import styles from '../Schools.module.css';

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface OnboardingStep {
  id: string;
  title: string;
  status: StepStatus;
  detail?: ReactNode;
  action?: ReactNode;
}

const STATUS_TEXT: Readonly<Record<StepStatus, string>> = {
  pending: 'Not started',
  running: 'In progress',
  done: 'Done',
  failed: 'Needs attention',
  skipped: 'Skipped',
};

function StepIcon({ status }: { status: StepStatus }) {
  switch (status) {
    case 'done':
      return <CheckCircle2 aria-hidden="true" className={cn(styles.stepIcon, styles.stepDone)} />;
    case 'failed':
      return <CircleAlert aria-hidden="true" className={cn(styles.stepIcon, styles.stepFailed)} />;
    case 'running':
      return (
        <LoaderCircle aria-hidden="true" className={cn(styles.stepIcon, styles.stepPending)} />
      );
    case 'skipped':
      return <CircleMinus aria-hidden="true" className={cn(styles.stepIcon, styles.stepPending)} />;
    default:
      return <Circle aria-hidden="true" className={cn(styles.stepIcon, styles.stepPending)} />;
  }
}

/**
 * Each onboarding request reported separately: a step shows "Done" only after the backend
 * confirmed it, and a failed step keeps the steps before it (a school is never undone because
 * its invitation failed).
 */
export function OnboardingProgress({ steps }: { steps: readonly OnboardingStep[] }) {
  return (
    <Card as="section" aria-label="Onboarding progress" title="Onboarding progress">
      <ol className={styles.steps} aria-live="polite">
        {steps.map((step) => (
          <li key={step.id} className={styles.step}>
            <StepIcon status={step.status} />
            <div className={styles.stepBody}>
              <span className={styles.stepTitle}>
                {step.title}
                <span className="srOnly"> — {STATUS_TEXT[step.status]}</span>
              </span>
              {step.detail && <span className={styles.muted}>{step.detail}</span>}
              {step.action}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
