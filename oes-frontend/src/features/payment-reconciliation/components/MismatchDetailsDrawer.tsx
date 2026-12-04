import { Drawer } from '@/components/modals/Drawer';
import { type Mismatch } from '@/types/payment-reconciliation';

import {
  formatDateTime,
  formatMoney,
  INVESTIGATION_TEXT,
  MISMATCH_TYPE_TEXT,
  missingFromText,
  NOT_AVAILABLE,
  PAYMENT_STATUS_TEXT,
} from '../reconciliation-model';
import { CodeBadge } from './CodeBadge';

import styles from '../Reconciliation.module.css';

/**
 * Everything the backend reported about one mismatch. Read-only: there is no approved API to
 * change or resolve a mismatch, so no such action is offered.
 */
export function MismatchDetailsDrawer({
  mismatch,
  onClose,
}: {
  mismatch: Mismatch | null;
  onClose: () => void;
}) {
  const rows = mismatch
    ? [
        {
          label: 'Mismatch type',
          value: <CodeBadge value={mismatch.type} table={MISMATCH_TYPE_TEXT} />,
        },
        ...(missingFromText(mismatch.missingFrom)
          ? [{ label: 'Missing from', value: missingFromText(mismatch.missingFrom) }]
          : []),
        { label: 'Reason', value: mismatch.reason ?? NOT_AVAILABLE },
        { label: 'Internal payment reference', value: mismatch.internalReference ?? NOT_AVAILABLE },
        { label: 'Gateway reference', value: mismatch.gatewayReference ?? NOT_AVAILABLE },
        {
          label: 'Internal amount',
          value: formatMoney(mismatch.internalAmount, mismatch.currency),
        },
        {
          label: 'Gateway amount',
          value: formatMoney(mismatch.gatewayAmount, mismatch.currency),
        },
        { label: 'Currency', value: mismatch.currency ?? NOT_AVAILABLE },
        {
          label: 'Internal status',
          value: <CodeBadge value={mismatch.internalStatus} table={PAYMENT_STATUS_TEXT} />,
        },
        { label: 'Gateway status', value: mismatch.gatewayStatus ?? NOT_AVAILABLE },
        { label: 'Detected', value: formatDateTime(mismatch.detectedAt) },
        {
          label: 'Investigation status',
          value: <CodeBadge value={mismatch.investigationStatus} table={INVESTIGATION_TEXT} />,
        },
        { label: 'Investigation notes', value: mismatch.resolutionNotes ?? NOT_AVAILABLE },
      ]
    : [];

  return (
    <Drawer
      open={mismatch !== null}
      onClose={onClose}
      title="Mismatch details"
      description={mismatch ? `Mismatch ${mismatch.id}` : undefined}
    >
      <dl className={styles.drawerDetails}>
        {rows.map((row) => (
          <div key={row.label} className={styles.stat}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </Drawer>
  );
}
