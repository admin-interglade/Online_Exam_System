import { AlertCircle, Check } from 'lucide-react';

import { cn } from '@/utils/class-names';

import styles from './Stepper.module.css';

export type StepStatus = 'complete' | 'current' | 'upcoming' | 'error';

export interface StepperStep {
  id: string;
  label: string;
  description?: string;
  /** Marks the step as failed; overrides the derived status. */
  error?: boolean;
}

export interface StepperProps {
  steps: StepperStep[];
  /** Zero-based index of the current step. */
  currentStep: number;
  /** Accessible name, e.g. "Exam setup progress". */
  'aria-label'?: string;
  className?: string;
}

const STATUS_TEXT: Record<StepStatus, string> = {
  complete: 'Completed',
  current: 'Current step',
  upcoming: 'Not started',
  error: 'Has errors',
};

function getStatus(step: StepperStep, index: number, currentStep: number): StepStatus {
  if (step.error) return 'error';
  if (index < currentStep) return 'complete';
  if (index === currentStep) return 'current';
  return 'upcoming';
}

/** Progress indicator for multi-step flows. Horizontal on desktop, vertical on mobile. */
export function Stepper({
  steps,
  currentStep,
  'aria-label': ariaLabel = 'Progress',
  className,
}: StepperProps) {
  return (
    <ol aria-label={ariaLabel} className={cn(styles.stepper, className)}>
      {steps.map((step, index) => {
        const status = getStatus(step, index, currentStep);
        return (
          <li
            key={step.id}
            className={cn(styles.step, styles[status])}
            aria-current={index === currentStep ? 'step' : undefined}
          >
            <span className={styles.marker} aria-hidden="true">
              {status === 'complete' && <Check />}
              {status === 'error' && <AlertCircle />}
              {(status === 'current' || status === 'upcoming') && index + 1}
            </span>
            <span className={styles.text}>
              <span className={styles.label}>{step.label}</span>
              {step.description && <span className={styles.description}>{step.description}</span>}
              <span className="srOnly">{`, ${STATUS_TEXT[status]}`}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
