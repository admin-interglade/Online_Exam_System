import { useRegenerateCertificate, useRevokeCertificate } from '@/hooks/use-certificates';
import { useNotify } from '@/hooks/use-notify';
import { type AdminCertificate } from '@/types/certificates';

import { ReasonDialog } from './ReasonDialog';

export type CertificateAction = 'revoke' | 'regenerate';

/**
 * Revoke or regenerate one certificate, after confirmation and with a reason. The lists are read
 * again afterwards, so the status shown is always the server's.
 */
export function CertificateActionDialog({
  action,
  certificate,
  onChanged,
  onClose,
}: {
  action: CertificateAction;
  certificate: Pick<AdminCertificate, 'certificateId' | 'status' | 'student'>;
  onChanged: () => void;
  onClose: () => void;
}) {
  const revoke = useRevokeCertificate();
  const regenerate = useRegenerateCertificate();
  const notify = useNotify();
  const { certificateId } = certificate;
  const retry = certificate.status === 'GENERATING';

  if (action === 'revoke') {
    return (
      <ReasonDialog
        title={`Revoke certificate ${certificateId}?`}
        description={`The certificate of ${certificate.student.name} will show as revoked on the public verification page and can no longer be downloaded by the student. The record is kept for audit.`}
        confirmLabel="Revoke certificate"
        tone="danger"
        action="revoke the certificate"
        onSubmit={(reason) => revoke.mutateAsync({ certificateId, reason })}
        onDone={() => {
          notify.success(`Certificate ${certificateId} was revoked.`, {
            title: 'Certificate revoked',
          });
          onChanged();
          onClose();
        }}
        onStale={onChanged}
        onClose={onClose}
      />
    );
  }

  return (
    <ReasonDialog
      title={
        retry ? `Retry generating ${certificateId}?` : `Regenerate certificate ${certificateId}?`
      }
      description={
        retry
          ? 'The certificate is generated again with the active template.'
          : 'A new certificate with a new ID is generated with the active template. The current one stays valid until the new one is issued, then it is marked as replaced. Nothing is overwritten.'
      }
      confirmLabel={retry ? 'Retry generation' : 'Regenerate'}
      action="regenerate the certificate"
      onSubmit={async (reason) => {
        const result = await regenerate.mutateAsync({ certificateId, reason });
        notify.success(
          result.kind === 'RETRY'
            ? `Generation of ${certificateId} was queued again.`
            : `New certificate ${result.certificateId} is being generated.`,
          { title: result.kind === 'RETRY' ? 'Generation retried' : 'Regeneration started' },
        );
      }}
      onDone={() => {
        onChanged();
        onClose();
      }}
      onStale={onChanged}
      onClose={onClose}
    />
  );
}
