import { useEffect, useState } from 'react';

import { formatDuration } from '../password-recovery-model';

import styles from '../Authentication.module.css';

export interface ResendCodeControlProps {
  /** When the last code was requested (Date.now() when the server accepted it). */
  sentAt: number;
  cooldownSeconds: number;
  resendsLeft: number;
  sending: boolean;
  onResend: () => void;
}

/** Seconds until `sentAt + seconds`, ticking once a second. Display only. */
function useSecondsLeft(sentAt: number, seconds: number): number {
  const deadline = sentAt + seconds * 1000;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [deadline]);
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/**
 * "Send a new code", disabled through the configured cooldown and once the allowed number of
 * new codes is used. The server applies the same limits silently, whatever this shows.
 */
export function ResendCodeControl({
  sentAt,
  cooldownSeconds,
  resendsLeft,
  sending,
  onResend,
}: ResendCodeControlProps) {
  const secondsLeft = useSecondsLeft(sentAt, cooldownSeconds);
  const waiting = secondsLeft > 0;
  const exhausted = resendsLeft <= 0;

  return (
    <div className={styles.resend}>
      <p className={styles.note}>
        {exhausted
          ? 'No more new codes can be sent right now. Try again later.'
          : waiting
            ? `Didn't get the code? Resend in ${formatDuration(secondsLeft)}`
            : `Didn't get the code? ${String(resendsLeft)} new ${resendsLeft === 1 ? 'code' : 'codes'} left.`}
      </p>
      <button
        type="button"
        className={styles.resendButton}
        disabled={waiting || exhausted || sending}
        aria-busy={sending || undefined}
        onClick={onResend}
      >
        {sending ? 'Sending…' : 'Resend code'}
      </button>
    </div>
  );
}
