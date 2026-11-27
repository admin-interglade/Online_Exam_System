import { type ReactNode, useRef, useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { KEYS } from '@/constants/keyboard';

import { Modal } from './Modal';

import styles from './ConfirmDialog.module.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  /** Explicit action text, e.g. "Delete user". Never a generic "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  /** May return a promise; the dialog shows loading and blocks repeat clicks until it settles. */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /**
   * Called when onConfirm throws/rejects. The dialog stays open. Without this handler the
   * error is re-thrown so it is never silently swallowed.
   */
  onError?: (error: unknown) => void;
  /** When set, the user must type this exact text to enable the confirm button. */
  confirmationText?: string;
}

/** Confirmation step for consequential actions, with optional type-to-confirm. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onCancel,
  onError,
  confirmationText,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState('');
  const [wasOpen, setWasOpen] = useState(open);
  const pendingRef = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Reset the typed confirmation each time the dialog re-opens.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTyped('');
  }

  const confirmationMet = confirmationText === undefined || typed === confirmationText;

  const handleConfirm = async () => {
    if (pendingRef.current || !confirmationMet) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await onConfirm();
    } catch (error: unknown) {
      if (!onError) throw error;
      onError(error);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const initialFocusRef =
    confirmationText !== undefined ? inputRef : tone === 'danger' ? cancelRef : undefined;

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      size="sm"
      initialFocusRef={initialFocusRef}
      preventClose={pending}
      closeOnOverlayClick={tone !== 'danger'}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            onClick={() => void handleConfirm()}
            loading={pending}
            disabled={!confirmationMet}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {confirmationText !== undefined && (
        <TextInput
          ref={inputRef}
          className={styles.confirmation}
          label={
            <>
              Type <strong>{confirmationText}</strong> to confirm
            </>
          }
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === KEYS.ENTER) void handleConfirm();
          }}
          autoComplete="off"
          spellCheck={false}
          disabled={pending}
        />
      )}
    </Modal>
  );
}
