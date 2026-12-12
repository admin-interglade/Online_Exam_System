import { useParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Spinner } from '@/components/loaders/Spinner';
import { useCertificateVerification } from '@/hooks/use-level3-results';

import { formatDay } from '../level3-results-model';

import styles from '../Level3Results.module.css';

/**
 * Public page for checking a certificate number (no sign-in). The server returns only what is
 * needed to validate it; nothing here decides validity.
 */
export function VerifyCertificatePage() {
  const { certificateNumber = '' } = useParams();
  const result = useCertificateVerification(certificateNumber);
  const data = result.data;

  return (
    <main className={styles.public}>
      <h1>Certificate verification</h1>
      {result.isPending && <Spinner label="Checking the certificate" />}
      {result.isError && (
        <Alert status="error" title="We couldn't check this certificate">
          Check the certificate number and your connection, then try again.
        </Alert>
      )}
      {data &&
        (data.valid ? (
          <>
            <Alert status="success" title="Valid certificate">
              This certificate was issued by the organization.
            </Alert>
            <dl className={styles.detail}>
              <dt>Certificate</dt>
              <dd>{data.certificateNumber ?? certificateNumber}</dd>
              <dt>Awarded to</dt>
              <dd>{data.studentName ?? '—'}</dd>
              <dt>Exam</dt>
              <dd>{data.examName ?? '—'}</dd>
              {data.level && (
                <>
                  <dt>Level</dt>
                  <dd>{data.level}</dd>
                </>
              )}
              <dt>Achievement</dt>
              <dd>{data.achievement ?? (data.rank ? `Rank ${String(data.rank)}` : '—')}</dd>
              <dt>Issued</dt>
              <dd>{formatDay(data.issueDate)}</dd>
            </dl>
          </>
        ) : (
          <Alert status="error" title="Not a valid certificate">
            {data.status === 'REVOKED'
              ? 'This certificate was revoked and is no longer valid.'
              : 'No valid certificate matches this number.'}
          </Alert>
        ))}
    </main>
  );
}
