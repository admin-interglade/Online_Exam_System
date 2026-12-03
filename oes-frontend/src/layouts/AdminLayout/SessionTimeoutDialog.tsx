import { useRef } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';
import { formatCountdown } from '@/utils/idle-timer';

import styles from './SessionTimeoutDialog.module.css';

export interface SessionTimeoutDialogProps {
  open: boolean;
  remainingMs: number;
  continuing: boolean;
  /** The last "Stay signed in" could not reach the server. */
  failed: boolean;
  onContinue: () => void;
  onSignOut: () => void;
}

/**
 * Inactivity warning for administrative sessions. "Stay signed in" has focus, so Enter keeps
 * the session; Escape does the same (the user is evidently present). The countdown is visual;
 * screen readers hear the description once when the dialog opens, not every second.
 */
export function SessionTimeoutDialog({
  open,
  remainingMs,
  continuing,
  failed,
  onContinue,
  onSignOut,
}: SessionTimeoutDialogProps) {
  const continueRef = useRef<HTMLButtonElement>(null);
  const countdown = formatCountdown(remainingMs);

  return (
    <Modal
      open={open}
      onClose={onContinue}
      size="sm"
      title="Are you still there?"
      description="For your security, you will be signed out soon because there has been no activity. Choose Stay signed in to continue."
      closeOnOverlayClick={false}
      hideCloseButton
      preventClose={continuing}
      initialFocusRef={continueRef}
      footer={
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onSignOut} disabled={continuing}>
            Sign out now
          </Button>
          <Button ref={continueRef} onClick={onContinue} loading={continuing}>
            Stay signed in
          </Button>
        </div>
      }
    >
      <p className={styles.countdown} role="timer" aria-live="off">
        <span className="srOnly">Time left: </span>
        {countdown}
      </p>
      {failed && (
        <Alert status="error" className={styles.error}>
          We couldn&apos;t reach the server. Check your connection and try again.
        </Alert>
      )}
    </Modal>
  );
}
