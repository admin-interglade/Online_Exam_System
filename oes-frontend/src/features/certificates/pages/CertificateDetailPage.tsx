import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Download, RefreshCw, ShieldCheck, ShieldX } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useAdminCertificate, useSignedDownload } from '@/hooks/use-certificates';
import { normalizeApiError } from '@/services/api/api-error';
import { type AdminCertificateDetail } from '@/types/certificates';

import { CERTIFICATES_MANAGE } from '../access';
import { adminDownloadLink } from '../admin-download';
import {
  downloadErrorText,
  formatDate,
  formatDateTime,
  GENERATION_META,
  HISTORY_LABELS,
  STATUS_META,
  TYPE_LABELS,
} from '../certificate-model';
import {
  type CertificateAction,
  CertificateActionDialog,
} from '../components/CertificateActionDialog';
import { CERTIFICATE_PATHS } from '../paths';

import styles from '../Certificates.module.css';

function Facts({ item }: { item: AdminCertificateDetail }) {
  const rows: [string, string][] = [
    ['Student', item.student.name],
    ['School', item.student.schoolName ?? '—'],
    ['Exam', item.examName],
    ['Level', item.levelName],
    ['Exam cycle', item.examCycle ?? '—'],
    ['Certificate type', TYPE_LABELS[item.certificateType]],
    ['Issued on', formatDate(item.issuedAt)],
    [
      'Template',
      item.template ? `${item.template.name} (v${String(item.template.templateVersion)})` : '—',
    ],
    ['Revision', String(item.revision)],
    ['Result version', String(item.resultVersion)],
  ];
  return (
    <Card as="section" title="Details">
      <dl className={styles.facts}>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function History({ item }: { item: AdminCertificateDetail }) {
  return (
    <Card as="section" title="History">
      {item.history.length === 0 ? (
        <p className={styles.muted}>No events recorded.</p>
      ) : (
        <ol className={styles.history}>
          {item.history.map((entry, index) => (
            <li key={`${entry.at}-${String(index)}`}>
              <span className={styles.name}>{HISTORY_LABELS[entry.event] ?? entry.event}</span>
              <span className={styles.muted}>
                {formatDateTime(entry.at)}
                {entry.actor ? ` · ${entry.actor}` : ' · System'}
              </span>
              {entry.reason && <span>{entry.reason}</span>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/** One certificate: details, generation failure, revocation, links between revisions and history. */
export function CertificateDetailPage() {
  const { certificateId = '' } = useParams();
  const query = useAdminCertificate(certificateId);
  const can = useAccess();
  const manage = can(CERTIFICATES_MANAGE);
  const [acting, setActing] = useState<CertificateAction | null>(null);
  const { download, pendingKey, error, clearError } = useSignedDownload(adminDownloadLink);
  const back = (
    <Link className={styles.back} to={CERTIFICATE_PATHS.issued}>
      <ArrowLeft aria-hidden="true" /> Back to issued certificates
    </Link>
  );

  if (query.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading the certificate">
        {back}
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }
  if (query.isError) {
    const failure = normalizeApiError(query.error);
    return (
      <div className={styles.page}>
        {back}
        <ErrorState
          title={
            failure.kind === 'notFound'
              ? 'Certificate not found'
              : "We couldn't load the certificate"
          }
          message={
            failure.kind === 'notFound'
              ? 'No certificate has this ID in your organization.'
              : failure.userMessage
          }
          onRetry={failure.kind === 'notFound' ? undefined : () => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }

  const item = query.data;
  const status = STATUS_META[item.status];
  const generation =
    item.generation && (item.generation.status === 'FAILED' || item.generation.status === 'DEAD')
      ? item.generation
      : null;
  const live = item.status === 'ISSUED' || item.status === 'GENERATING';

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={<span className={styles.code}>{item.certificateId}</span>}
        description={`${TYPE_LABELS[item.certificateType]} · ${item.student.name}`}
        actions={
          <div className={styles.actions}>
            <Badge tone={status.tone} size="md" dot>
              {status.label}
            </Badge>
            {item.issuedAt && (
              <Button
                variant="secondary"
                leadingIcon={<Download aria-hidden="true" />}
                loading={pendingKey !== null}
                disabled={pendingKey !== null}
                onClick={() => void download(item.certificateId, item.certificateId)}
              >
                Download PDF
              </Button>
            )}
            {manage && live && (
              <Button
                variant="secondary"
                leadingIcon={<RefreshCw aria-hidden="true" />}
                onClick={() => setActing('regenerate')}
              >
                {item.status === 'GENERATING' ? 'Retry generation' : 'Regenerate'}
              </Button>
            )}
            {manage && live && (
              <Button
                variant="danger"
                leadingIcon={<ShieldX aria-hidden="true" />}
                onClick={() => setActing('revoke')}
              >
                Revoke
              </Button>
            )}
          </div>
        }
      />
      {error && (
        <Alert status="error" title="Download failed" onDismiss={clearError}>
          {downloadErrorText(error)}
        </Alert>
      )}
      {generation && (
        <Alert
          status={generation.status === 'DEAD' ? 'error' : 'warning'}
          title={GENERATION_META[generation.status].label}
        >
          {`${generation.lastError ?? 'Generation failed.'} Attempts: ${String(generation.attempts)} of ${String(generation.maxAttempts)}.`}
          {generation.nextRunAt ? ` Next try: ${formatDateTime(generation.nextRunAt)}.` : ''}
        </Alert>
      )}
      {item.status === 'REVOKED' && (
        <Alert status="error" title="Revoked">
          {`Revoked on ${formatDateTime(item.revokedAt)}${item.revokedBy ? ` by ${item.revokedBy}` : ''}. Reason: ${item.revocationReason ?? '—'}`}
        </Alert>
      )}
      {item.outdatedResult && (
        <Alert status="warning" title="The result was re-evaluated">
          This certificate was created from an earlier version of the student's result. Review it
          and regenerate or revoke it if needed.
        </Alert>
      )}
      {(item.supersedes ?? item.supersededBy) && (
        <p className={styles.actions}>
          {item.supersedes && (
            <Link to={CERTIFICATE_PATHS.detail(item.supersedes)}>Replaces {item.supersedes}</Link>
          )}
          {item.supersededBy && (
            <Link to={CERTIFICATE_PATHS.detail(item.supersededBy)}>
              Replaced by {item.supersededBy}
            </Link>
          )}
        </p>
      )}
      <Facts item={item} />
      <Link
        className={styles.back}
        to={CERTIFICATE_PATHS.verify(item.certificateId)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ShieldCheck aria-hidden="true" /> Open the public verification page
      </Link>
      <History item={item} />
      {acting && (
        <CertificateActionDialog
          action={acting}
          certificate={item}
          onChanged={() => void query.refetch()}
          onClose={() => setActing(null)}
        />
      )}
    </div>
  );
}
