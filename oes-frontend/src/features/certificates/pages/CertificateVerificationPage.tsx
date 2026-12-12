import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { AlertTriangle, CheckCircle2, SearchX, ShieldCheck, XCircle } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useCertificateVerification } from '@/hooks/use-certificates';
import { normalizeApiError } from '@/services/api/api-error';
import { type CertificateVerification } from '@/types/certificates';

import {
  cleanCertificateNumber,
  formatDate,
  levelLabel,
  TYPE_LABELS,
  VERIFICATION_TEXT,
} from '../certificate-model';
import { CERTIFICATE_PATHS } from '../paths';

import styles from '../Certificates.module.css';

const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle } as const;

/** The verification answer: status first, then only what the backend returned. */
function Verdict({ result }: { result: CertificateVerification }) {
  const text = VERIFICATION_TEXT[result.status];
  const Icon = ICONS[text.tone];
  return (
    <Card as="section" aria-labelledby="verification-title">
      <div className={styles.verifyResult}>
        <div className={styles.verdict} role="status">
          <Icon aria-hidden="true" className={styles[text.tone]} />
          <div className={styles.stack}>
            <h2 id="verification-title">{text.title}</h2>
            <p className={styles.muted}>{text.message}</p>
          </div>
        </div>
        <dl className={styles.facts}>
          <div>
            <dt>Certificate ID</dt>
            <dd className={styles.code}>{result.certificateId}</dd>
          </div>
          <div>
            <dt>Certificate type</dt>
            <dd>{TYPE_LABELS[result.certificateType]}</dd>
          </div>
          <div>
            <dt>Student name</dt>
            <dd>{result.studentName}</dd>
          </div>
          {result.examName ? (
            <div>
              <dt>Exam</dt>
              <dd>{result.examName}</dd>
            </div>
          ) : null}
          <div>
            <dt>Exam level</dt>
            <dd>{levelLabel(result.examLevel)}</dd>
          </div>
          {result.examCycle ? (
            <div>
              <dt>Exam cycle</dt>
              <dd>{result.examCycle}</dd>
            </div>
          ) : null}
          <div>
            <dt>Issue date</dt>
            <dd>{formatDate(result.issuedAt)}</dd>
          </div>
          {result.status === 'REVOKED' && result.revokedAt ? (
            <div>
              <dt>Revoked on</dt>
              <dd>{formatDate(result.revokedAt)}</dd>
            </div>
          ) : null}
          {result.supersededBy ? (
            <div>
              <dt>Replaced by</dt>
              <dd className={styles.code}>{result.supersededBy}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </Card>
  );
}

function Result({ certificateNumber }: { certificateNumber: string }) {
  const query = useCertificateVerification(certificateNumber);
  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Verifying the certificate">
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }
  if (query.isError) {
    const error = normalizeApiError(query.error);
    if (error.kind === 'notFound' || error.code === 'CERTIFICATE_NOT_FOUND') {
      return (
        <Card as="section" aria-labelledby="verification-title">
          <div className={styles.verdict} role="status">
            <SearchX aria-hidden="true" className={styles.error} />
            <div className={styles.stack}>
              <h2 id="verification-title">Certificate not found</h2>
              <p className={styles.muted}>
                No issued certificate has the ID {certificateNumber}. Check the ID and try again.
              </p>
            </div>
          </div>
        </Card>
      );
    }
    return (
      <ErrorState
        title="We couldn't verify the certificate"
        message={
          error.kind === 'rateLimited'
            ? 'Too many checks in a short time. Please wait a moment and try again.'
            : 'Check your connection and try again.'
        }
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <Verdict result={query.data} />;
}

/**
 * Public certificate verification (no sign-in): opened from the QR code on a certificate or by
 * typing a certificate ID. Shows only the minimum the verification API returns.
 */
export function CertificateVerificationPage() {
  const { certificateNumber = '' } = useParams();
  const navigate = useNavigate();
  const current = cleanCertificateNumber(certificateNumber);
  const [typed, setTyped] = useState(current);

  return (
    <div className={styles.verify}>
      <div className={styles.stack}>
        <h1 className={styles.verdict}>
          <ShieldCheck aria-hidden="true" /> Certificate verification
        </h1>
        <p className={styles.muted}>
          Check that a certificate was issued by the examination board and is still valid.
        </p>
      </div>
      {current !== '' && <Result certificateNumber={current} />}
      <form
        className={styles.verifyForm}
        onSubmit={(event) => {
          event.preventDefault();
          const next = cleanCertificateNumber(typed);
          if (next !== '') void navigate(CERTIFICATE_PATHS.verify(next));
        }}
      >
        <TextInput
          label={current === '' ? 'Certificate ID' : 'Verify another certificate'}
          placeholder="CERT-2026-…"
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <Button type="submit" disabled={cleanCertificateNumber(typed) === ''}>
          Verify
        </Button>
      </form>
    </div>
  );
}
