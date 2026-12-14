import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { RotateCcw } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import {
  type ReattemptCycle,
  type ReattemptEligibility,
  type ReattemptFee,
} from '@/types/reattempt';
import {
  formatDisplayDay as formatDate,
  formatDisplayMoney as formatMoney,
} from '@/utils/display-day';

import { REATTEMPT_CONTENT } from '../content/reattempt-content';

import styles from '../Reattempt.module.css';

const COPY = REATTEMPT_CONTENT.eligible;

export interface EligibleViewProps {
  eligibility: ReattemptEligibility;
  /** The server's eligible cycles; more than one lets the student choose. */
  cycles: readonly ReattemptCycle[];
  cyclesFailed: boolean;
  busy: boolean;
  onRegister: (examId: string) => void;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const feeText = (fee: ReattemptFee | null): string =>
  !fee || fee.free || !fee.required ? COPY.free : formatMoney(fee.amount, fee.currency);

/** The eligible state: the server's facts, an exam choice when there are several, one button. */
export function EligibleView({
  eligibility,
  cycles,
  cyclesFailed,
  busy,
  onRegister,
}: EligibleViewProps) {
  const { lastAttempt, nextEligibleExam } = eligibility;
  const [chosen, setChosen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const defaultId = nextEligibleExam?.examId ?? cycles[0]?.examId ?? null;
  const examId = chosen ?? defaultId;
  const cycle = cycles.find((item) => item.examId === examId) ?? null;
  const exam = cycle
    ? { name: cycle.name, date: cycle.examDate, deadline: cycle.registrationDeadline }
    : nextEligibleExam
      ? {
          name: nextEligibleExam.name,
          date: nextEligibleExam.examDate,
          deadline: nextEligibleExam.registrationDeadline,
        }
      : null;
  const fee = cycle?.fee ?? eligibility.fee;
  const free = !fee || fee.free || !fee.required;
  const closed = cycle ? !cycle.registrationOpen : false;
  const result = lastAttempt?.result ?? null;

  const register = () => {
    if (examId === null || busy) return;
    if (free) setConfirming(true);
    else onRegister(examId);
  };

  return (
    <Card as="section" aria-label={COPY.title}>
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h2 className={styles.heading}>{COPY.title}</h2>
            <p className={styles.muted}>{COPY.subtitle}</p>
          </div>
          <div className={styles.tags}>
            <Badge tone="success">{feeText(fee)}</Badge>
          </div>
        </div>

        <dl className={styles.facts} aria-label={COPY.nextExam}>
          {lastAttempt && (
            <Fact label={COPY.previous}>
              {lastAttempt.examName}
              {lastAttempt.scorePercentage !== null &&
                ` - ${COPY.previousScore(lastAttempt.scorePercentage)}`}
              {result && ` - ${REATTEMPT_CONTENT.resultLabels[result]}`}
            </Fact>
          )}
          {exam && <Fact label={COPY.nextExam}>{exam.name}</Fact>}
          {exam?.date && <Fact label={COPY.examDate}>{formatDate(exam.date)}</Fact>}
          {exam?.deadline && (
            <Fact label={COPY.registrationDeadline}>{formatDate(exam.deadline)}</Fact>
          )}
          <Fact label={COPY.attempts}>
            {COPY.attemptsUsed(
              eligibility.previousAttempts,
              eligibility.maxAttempts,
              eligibility.remainingAttempts,
            )}
          </Fact>
          <Fact label={COPY.fee}>{feeText(fee)}</Fact>
        </dl>

        {cycles.length > 1 && (
          <RadioGroup
            legend={COPY.cycleLegend}
            value={examId}
            onChange={setChosen}
            options={cycles.map((item) => ({
              value: item.examId,
              label: `${item.name} - ${COPY.cycleDetail(
                formatDate(item.examDate),
                formatDate(item.registrationDeadline),
              )}`,
              disabled: !item.registrationOpen,
            }))}
          />
        )}
        {cyclesFailed && <Alert status="info">{COPY.cyclesLoadError}</Alert>}
        {closed && <Alert status="info">{COPY.cycleClosed}</Alert>}

        <div className={styles.actions}>
          <Button
            size="lg"
            leadingIcon={<RotateCcw aria-hidden="true" />}
            loading={busy}
            disabled={examId === null || closed}
            onClick={register}
          >
            {COPY.register}
          </Button>
          <Link to={ROUTES.STUDENT_EXAM_HISTORY}>{REATTEMPT_CONTENT.history.link}</Link>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={COPY.confirmTitle}
        description={COPY.confirmFree(exam?.name ?? '')}
        confirmLabel={COPY.confirmLabel}
        cancelLabel={COPY.cancelLabel}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          setConfirming(false);
          if (examId !== null) onRegister(examId);
        }}
      />
    </Card>
  );
}
