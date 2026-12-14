import { useParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Spinner } from '@/components/loaders/Spinner';
import { formatDay } from '@/features/level-3/level-3-model';
import { useAdmitCardVerification } from '@/hooks/use-level-3';
import { type VerifyStatus } from '@/types/level-3';

import styles from '../Verify.module.css';

const PROBLEM_TEXT: Readonly<Record<Exclude<VerifyStatus, 'VALID'>, string>> = {
  CANCELLED: 'This admit card was cancelled. Do not admit the candidate with it.',
  SUPERSEDED: 'A newer admit card was issued. Ask the candidate for the latest one.',
  NOT_PUBLISHED: 'This admit card has not been published yet.',
  EXPIRED: 'This admit card is for an exam date that has passed.',
  INVALID: 'This code is not a genuine admit card.',
};

/**
 * Public page opened by scanning the QR code on a Level 3 admit card. The server validates the
 * token and returns only what venue staff need; nothing here decides validity.
 */
export function VerifyAdmitCardPage() {
  const { token = '' } = useParams();
  const result = useAdmitCardVerification(token);

  return (
    <main className={styles.page}>
      <h1>Admit card verification</h1>
      {result.isPending && <Spinner label="Checking the admit card" />}
      {result.isError && (
        <Alert status="error" title="We couldn't check this admit card">
          Check your connection and scan the code again.
        </Alert>
      )}
      {result.data &&
        (result.data.valid ? (
          <>
            <Alert status="success" title="Valid admit card">
              This admit card is genuine and current.
            </Alert>
            <dl className={styles.detail}>
              <dt>Candidate</dt>
              <dd>{result.data.studentName ?? '—'}</dd>
              <dt>Roll number</dt>
              <dd>{result.data.rollNumber ?? '—'}</dd>
              <dt>Exam date</dt>
              <dd>{formatDay(result.data.examDate)}</dd>
              <dt>Venue</dt>
              <dd>{result.data.venue ?? '—'}</dd>
              <dt>Slot</dt>
              <dd>{result.data.slot ?? '—'}</dd>
            </dl>
          </>
        ) : (
          <Alert status="error" title="Not a valid admit card">
            {PROBLEM_TEXT[result.data.status === 'VALID' ? 'INVALID' : result.data.status]}
          </Alert>
        ))}
    </main>
  );
}
