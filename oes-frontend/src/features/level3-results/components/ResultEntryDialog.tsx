import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useCorrectResult, useSaveResult } from '@/hooks/use-level3-results';
import { REASON_MAX, type ResultRow } from '@/types/level3-results';

import {
  describeResultsFailure,
  formatScore,
  type ResultsFailure,
  validateReason,
  validateScore,
} from '../level3-results-model';

import styles from '../Level3Results.module.css';

/**
 * Enter a student's offline score (saved as a draft), or correct a finalized one with a reason.
 * The range check here is only a convenience: the server validates the score again.
 */
export function ResultEntryDialog({
  examId,
  row,
  mode,
  onSaved,
  onClose,
}: {
  examId: string;
  row: ResultRow;
  mode: 'enter' | 'correct';
  onSaved: (message: string) => void;
  onClose: () => void;
}) {
  const save = useSaveResult(examId);
  const correct = useCorrectResult(examId);
  const [score, setScore] = useState(row.score === null ? '' : String(row.score));
  const [remarks, setRemarks] = useState(row.remarks ?? '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ score?: string; reason?: string }>({});
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const pending = save.isPending || correct.isPending;

  const submit = async () => {
    if (pending) return;
    const next = {
      score: validateScore(score, row.maximumMarks),
      reason: mode === 'correct' ? validateReason(reason) : undefined,
    };
    setErrors(next);
    if (next.score || next.reason) return;
    setFailure(null);
    try {
      if (mode === 'correct') {
        if (!row.resultId) return;
        await correct.mutateAsync({
          resultId: row.resultId,
          score: Number(score),
          reason: reason.trim(),
        });
      } else {
        await save.mutateAsync({ studentId: row.studentId, score: Number(score), remarks });
      }
      onSaved(
        mode === 'correct'
          ? `The score of ${row.studentName} was corrected. Calculate the rankings again.`
          : `The score of ${row.studentName} was saved as a draft.`,
      );
      onClose();
    } catch (caught) {
      setFailure(describeResultsFailure(caught, 'result'));
    }
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={pending}
      title={mode === 'correct' ? 'Correct result' : 'Enter result'}
      description={`${row.studentName} (${row.rollNumber}). Maximum marks: ${formatScore(row.maximumMarks)}.`}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={pending} onClick={() => void submit()}>
            {mode === 'correct' ? 'Save correction' : 'Save draft'}
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <div className={styles.column}>
        <TextInput
          label="Score"
          required
          inputMode="decimal"
          value={score}
          error={errors.score}
          onChange={(event) => {
            setScore(event.target.value);
            setErrors((current) => ({ ...current, score: undefined }));
          }}
        />
        {mode === 'enter' ? (
          <Textarea
            label="Remarks"
            showCounter
            maxLength={REASON_MAX}
            value={remarks}
            onChange={(event) => {
              setRemarks(event.target.value);
            }}
          />
        ) : (
          <Textarea
            label="Reason for the correction"
            required
            showCounter
            maxLength={REASON_MAX}
            value={reason}
            error={errors.reason}
            onChange={(event) => {
              setReason(event.target.value);
              setErrors((current) => ({ ...current, reason: undefined }));
            }}
          />
        )}
      </div>
    </Modal>
  );
}
