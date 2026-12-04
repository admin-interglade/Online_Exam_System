import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { type ConfigStatus } from '@/types/fee-configuration';

export interface StatusChangeTarget {
  id: string;
  /** e.g. "coupon SCHOOL10" or "the fee for Junior · CYCLE-01". */
  name: string;
  next: ConfigStatus;
}

/** Confirms activating or deactivating a fee configuration or coupon. */
export function StatusChangeDialog({
  target,
  onConfirm,
  onCancel,
}: {
  target: StatusChangeTarget | null;
  onConfirm: (target: StatusChangeTarget) => Promise<void>;
  onCancel: () => void;
}) {
  const deactivate = target?.next === 'INACTIVE';
  return (
    <ConfirmDialog
      open={target !== null}
      tone={deactivate ? 'danger' : 'default'}
      title={deactivate ? `Deactivate ${target.name}?` : `Activate ${target?.name ?? ''}?`}
      description={
        deactivate
          ? 'It will no longer apply to new payments. Existing payments and history are kept. The change is recorded in the audit log.'
          : 'It will apply to new payments again from its effective dates. The change is recorded in the audit log.'
      }
      confirmLabel={deactivate ? 'Deactivate' : 'Activate'}
      onConfirm={() => (target ? onConfirm(target) : undefined)}
      onCancel={onCancel}
      onError={() => undefined}
    />
  );
}
