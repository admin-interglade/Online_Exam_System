import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useNotify } from '@/hooks/use-notify';
import { useChangeMaterialStatus } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type LifecycleAction } from '@/types/study-materials';

import { FIELD_LABEL } from '../form-model';

import styles from '../StudyMaterials.module.css';

export interface ActionTarget {
  id: string;
  title: string;
  action: LifecycleAction;
}

const COPY: Readonly<
  Record<
    LifecycleAction,
    { title: string; confirm: string; done: string; body: string; danger?: boolean }
  >
> = {
  publish: {
    title: 'Publish this material?',
    confirm: 'Publish',
    done: 'published',
    body: 'Students who match its visibility rule can open it at once.',
  },
  unpublish: {
    title: 'Unpublish this material?',
    confirm: 'Unpublish',
    done: 'unpublished',
    body: 'It returns to draft and students can no longer open it.',
  },
  archive: {
    title: 'Archive this material?',
    confirm: 'Archive',
    done: 'archived',
    body: 'It disappears from the student library and cannot be opened. It is kept, and you can restore it later.',
    danger: true,
  },
  restore: {
    title: 'Restore this material?',
    confirm: 'Restore',
    done: 'restored',
    body: 'It returns to draft. Publish it again when it is ready.',
  },
};

/** What the server refused, with every `details[]` entry named by its field. */
function failureOf(error: unknown): { message: string; problems: string[] } {
  const apiError = normalizeApiError(error);
  const problems = apiError.fieldErrors.map(
    ({ field, issue }) => `${FIELD_LABEL[field] ?? field}: ${issue}`,
  );
  if (apiError.code === 'STUDY_MATERIAL_NOT_PUBLISHABLE') {
    return { message: 'This material is not ready to publish. Fix these and try again.', problems };
  }
  if (apiError.code === 'STUDY_MATERIAL_ARCHIVED') {
    return { message: 'An archived material cannot be published. Restore it first.', problems };
  }
  if (apiError.kind === 'notFound') {
    return { message: 'This material no longer exists.', problems };
  }
  if (apiError.kind === 'forbidden') {
    return { message: 'You do not have permission to change study materials.', problems };
  }
  return { message: 'The change could not be made. Try again.', problems };
}

/** Confirmation for publish, unpublish, archive and restore; a refusal stays in the dialog. */
export function MaterialActionDialog({
  target,
  onClose,
  onDone,
}: {
  target: ActionTarget | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const notify = useNotify();
  const change = useChangeMaterialStatus();
  const [failure, setFailure] = useState<ReturnType<typeof failureOf> | null>(null);
  const copy = target ? COPY[target.action] : null;

  const close = () => {
    setFailure(null);
    onClose();
  };

  return (
    <ConfirmDialog
      open={target !== null}
      title={copy?.title ?? ''}
      tone={copy?.danger ? 'danger' : 'default'}
      confirmLabel={copy?.confirm ?? 'Confirm'}
      description={
        <>
          <span>
            {target ? `“${target.title}”. ` : ''}
            {copy?.body}
          </span>
          {failure && (
            <Alert status="error" title={failure.message}>
              {failure.problems.length > 0 && (
                <ul className={styles.problems}>
                  {failure.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              )}
            </Alert>
          )}
        </>
      }
      onCancel={close}
      onConfirm={async () => {
        if (!target || !copy) return;
        setFailure(null);
        await change.mutateAsync({ id: target.id, action: target.action });
        notify.success(`“${target.title}” is ${copy.done}.`);
        close();
        onDone?.();
      }}
      onError={(error) => {
        setFailure(failureOf(error));
      }}
    />
  );
}
