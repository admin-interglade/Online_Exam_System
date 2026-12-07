import { useState } from 'react';

import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useChangeSmsTemplateStatus } from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { type SmsTemplateSummary } from '@/types/messaging';

import {
  activationIssues,
  describeTarget,
  QUEUED_MESSAGES_TEXT,
  statusChangeFailure,
} from '../template-labels';

import styles from '../SmsTemplates.module.css';

export interface PendingStatusChange {
  template: Pick<
    SmsTemplateSummary,
    'id' | 'templateName' | 'eventLabel' | 'languageLabel' | 'version' | 'activeVersion'
  >;
  status: 'ACTIVE' | 'INACTIVE';
  /** The version to activate; the latest one when omitted. */
  version?: number;
}

/**
 * Confirms an activation or deactivation. The backend validates the version (placeholders and
 * DLT) before it activates it; when it refuses, its findings are listed and nothing changes.
 */
export function StatusChangeDialog({
  pending,
  onClose,
}: {
  pending: PendingStatusChange | null;
  onClose: () => void;
}) {
  const notify = useNotify();
  const change = useChangeSmsTemplateStatus();
  const [refusal, setRefusal] = useState<{ message: string; issues: string[] } | null>(null);
  const template = pending?.template;
  const activating = pending?.status === 'ACTIVE';
  const version = pending?.version ?? template?.version ?? 0;
  const target = template ? describeTarget(template) : '';
  const close = () => {
    setRefusal(null);
    onClose();
  };

  return (
    <ConfirmDialog
      open={pending !== null}
      tone={activating ? 'default' : 'danger'}
      title={
        activating
          ? `Activate version ${String(version)} of ${template?.templateName ?? ''}?`
          : `Deactivate ${template?.templateName ?? ''}?`
      }
      description={
        <span className={styles.column}>
          <span>
            {activating
              ? `After the server checks its placeholders and DLT details, version ${String(version)} is used for new ${target}${
                  template?.activeVersion != null && template.activeVersion !== version
                    ? `, replacing version ${String(template.activeVersion)}`
                    : ''
                }.`
              : `No new ${target} are created until a version is activated again.`}{' '}
            {QUEUED_MESSAGES_TEXT}
          </span>
          {refusal && (
            <span role="alert" className={styles.column}>
              <strong>{refusal.message}</strong>
              {refusal.issues.length > 0 && (
                <ul className={styles.list}>
                  {refusal.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </span>
          )}
        </span>
      }
      confirmLabel={activating ? `Activate version ${String(version)}` : 'Deactivate template'}
      onCancel={close}
      onConfirm={async () => {
        if (!pending || change.isPending) return;
        setRefusal(null);
        const updated = await change.mutateAsync({
          id: pending.template.id,
          status: pending.status,
          ...(pending.version === undefined ? {} : { version: pending.version }),
        });
        notify.success(
          pending.status === 'ACTIVE'
            ? `Version ${String(updated.activeVersion ?? version)} of ${updated.templateName} is now active.`
            : `${updated.templateName} is deactivated.`,
          { title: pending.status === 'ACTIVE' ? 'Template activated' : 'Template deactivated' },
        );
        close();
      }}
      onError={(error) => {
        const message = statusChangeFailure(error, activating);
        setRefusal({ message, issues: activationIssues(error) });
        notify.error(message, { title: activating ? 'Not activated' : 'Not deactivated' });
      }}
    />
  );
}
