import { Link } from 'react-router';
import { Award, Download, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type StudentCertificate } from '@/types/certificates';

import { formatDate, STATUS_META, TYPE_LABELS } from '../certificate-model';
import { CERTIFICATE_PATHS } from '../paths';

import styles from '../Certificates.module.css';

/** One of the student's certificates. Download is offered only for an issued certificate. */
export function CertificateCard({
  certificate,
  downloading,
  disabled,
  onDownload,
}: {
  certificate: StudentCertificate;
  downloading: boolean;
  disabled: boolean;
  onDownload: () => void;
}) {
  const status = STATUS_META[certificate.status];
  const typeLabel = TYPE_LABELS[certificate.certificateType];
  return (
    <Card as="article" className={styles.card} aria-label={`${typeLabel} certificate`}>
      <div className={styles.cardHeader}>
        <div className={styles.stack}>
          <h2 className={styles.name}>
            <Award aria-hidden="true" width={18} height={18} /> {typeLabel}
          </h2>
          <span className={styles.muted}>
            {certificate.examName ? `${certificate.examName} · ` : ''}
            {certificate.levelName}
            {certificate.examCycle ? ` · ${certificate.examCycle}` : ''}
          </span>
        </div>
        <Badge tone={status.tone} dot>
          {status.label}
        </Badge>
      </div>
      <dl className={styles.facts}>
        <div>
          <dt>Certificate ID</dt>
          <dd className={styles.code}>{certificate.certificateId}</dd>
        </div>
        <div>
          <dt>Issued on</dt>
          <dd>{formatDate(certificate.issuedAt)}</dd>
        </div>
      </dl>
      {certificate.status === 'GENERATING' && (
        <p className={styles.muted}>Your certificate is being prepared. Check back soon.</p>
      )}
      {certificate.status === 'REVOKED' && (
        <p className={styles.muted}>
          This certificate has been revoked and can no longer be downloaded.
        </p>
      )}
      <div className={styles.actions}>
        {certificate.status === 'ISSUED' && (
          <Button
            leadingIcon={<Download aria-hidden="true" />}
            loading={downloading}
            disabled={disabled}
            onClick={onDownload}
            aria-label={`Download ${typeLabel} certificate ${certificate.certificateId}`}
          >
            Download
          </Button>
        )}
        {certificate.status !== 'GENERATING' && (
          <Link
            to={CERTIFICATE_PATHS.verify(certificate.certificateId)}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.back}
          >
            <ShieldCheck aria-hidden="true" /> Verification page
          </Link>
        )}
      </div>
    </Card>
  );
}
