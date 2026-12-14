import { useCallback } from 'react';
import { Award } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSignedDownload, useStudentCertificates } from '@/hooks/use-certificates';
import { certificateService } from '@/services/certificates/certificate-service';

import { downloadErrorText } from '../certificate-model';
import { CertificateCard } from '../components/CertificateCard';

import styles from '../Certificates.module.css';

/**
 * Student Dashboard → Certificates: only the certificates the backend returns for the signed-in
 * student. Downloads go through a fresh short-lived link each time; the list is read again after
 * a failed download, since a certificate may have been revoked in the meantime.
 */
export function StudentCertificatesPage() {
  const query = useStudentCertificates();
  const { refetch } = query;
  const requestLink = useCallback(
    (certificateId: string) => certificateService.studentDownload(certificateId),
    [],
  );
  const { download, pendingKey, error, clearError } = useSignedDownload(requestLink);

  const startDownload = (certificateId: string) => {
    void download(certificateId, certificateId).then(() => {
      void refetch();
    });
  };

  const header = (
    <PageHeader
      title="My certificates"
      description="Download your official certificates and share their verification page."
    />
  );

  if (query.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your certificates">
        {header}
        <Skeleton variant="block" height="var(--space-24)" />
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="We couldn't load your certificates"
          message="Check your connection and try again."
          onRetry={() => void refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {header}
      {error && (
        <Alert status="error" title="Download failed" onDismiss={clearError}>
          {downloadErrorText(error)}
        </Alert>
      )}
      {query.data.length === 0 ? (
        <EmptyState
          icon={Award}
          title="No certificates yet"
          description="Certificates appear here once your exam results are published and you are eligible for one."
        />
      ) : (
        <ul className={styles.grid} aria-label="Certificates">
          {query.data.map((certificate) => (
            <li key={certificate.certificateId}>
              <CertificateCard
                certificate={certificate}
                downloading={pendingKey === certificate.certificateId}
                disabled={pendingKey !== null}
                onDownload={() => {
                  startDownload(certificate.certificateId);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
