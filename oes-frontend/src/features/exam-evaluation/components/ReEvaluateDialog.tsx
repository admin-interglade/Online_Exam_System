import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useReEvaluate } from '@/hooks/use-exam-evaluation';
import {
  RE_EVALUATION_REASON_MAX,
  type ReEvaluationResult,
  type ReEvaluationScope,
} from '@/types/exam-evaluation';

import {
  describeEvaluationFailure,
  type EvaluationFailure,
  initialReEvaluation,
  type ReEvaluationErrors,
  type ReEvaluationValues,
  toReEvaluationInput,
  validateReEvaluation,
} from '../evaluation-model';

import styles from '../ExamEvaluation.module.css';

const SCOPE_OPTIONS = [
  { value: 'ALL_ATTEMPTS', label: 'Every submitted attempt' },
  { value: 'AFFECTED_QUESTIONS', label: 'Only attempts that include certain questions' },
] as const;

/**
 * Queues a re-evaluation after an answer key was corrected. The new version is always the
 * current one plus one; the original evaluations are kept and every change is audited by the
 * server. Nothing is rescored here: the workers do it.
 */
export function ReEvaluateDialog({
  examId,
  currentVersion,
  onChanged,
  onClose,
}: {
  examId: string;
  currentVersion: number;
  /** Called when the server answered with a failure that makes the screen out of date. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const expected = currentVersion + 1;
  const reEvaluate = useReEvaluate(examId);
  const [values, setValues] = useState<ReEvaluationValues>(() => initialReEvaluation(expected));
  const [errors, setErrors] = useState<ReEvaluationErrors>({});
  const [failure, setFailure] = useState<EvaluationFailure | null>(null);
  const [result, setResult] = useState<ReEvaluationResult | null>(null);

  const change = (patch: Partial<ReEvaluationValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setErrors({});
  };

  const submit = () => {
    if (reEvaluate.isPending) return;
    // The version may have moved on while the dialog was open: always validate against it.
    const problems = validateReEvaluation(values, expected);
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setFailure(null);
    reEvaluate.mutate(toReEvaluationInput(values), {
      onSuccess: setResult,
      onError: (failed) => {
        const described = describeEvaluationFailure(failed, 're-evaluate');
        setFailure(described);
        if (described.reload) onChanged();
      },
    });
  };

  if (result) {
    return (
      <Modal
        open
        size="md"
        onClose={onClose}
        title="Re-evaluation queued"
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <Alert status="success" title={`${String(result.attemptsQueued)} attempts queued`}>
          Answer key version {result.answerKeyVersion} is now in use. The workers rescore the
          attempts in the background and the rankings are recalculated afterwards. The earlier
          evaluations are kept.
        </Alert>
      </Modal>
    );
  }

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={reEvaluate.isPending}
      title="Re-evaluate this exam"
      description="Use this after an answer key was corrected. Results are rescored with the keys stored now. The earlier evaluation of each attempt is kept for audit."
      footer={
        <>
          <Button variant="secondary" disabled={reEvaluate.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={reEvaluate.isPending} onClick={submit}>
            Queue re-evaluation
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
          {failure.issues.length > 0 && (
            <ul className={styles.blockers}>
              {failure.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <div className={styles.column}>
        <TextInput
          label="New answer key version"
          required
          inputMode="numeric"
          autoComplete="off"
          helperText={`The current version is ${String(currentVersion)}.`}
          value={values.answerKeyVersion}
          error={errors.answerKeyVersion}
          onChange={(event) => {
            change({ answerKeyVersion: event.target.value });
          }}
        />
        <Textarea
          label="Reason"
          required
          showCounter
          maxLength={RE_EVALUATION_REASON_MAX}
          value={values.reason}
          error={errors.reason}
          onChange={(event) => {
            change({ reason: event.target.value });
          }}
        />
        <RadioGroup
          legend="Which attempts"
          name="re-evaluation-scope"
          options={SCOPE_OPTIONS}
          value={values.scope}
          onChange={(scope) => {
            change({ scope: scope as ReEvaluationScope });
          }}
        />
        {values.scope === 'AFFECTED_QUESTIONS' && (
          <Textarea
            label="Question ids"
            required
            helperText="One per line, or separated by commas. Up to 200."
            value={values.questionIds}
            error={errors.questionIds}
            onChange={(event) => {
              change({ questionIds: event.target.value });
            }}
          />
        )}
      </div>
    </Modal>
  );
}
