import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';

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
      <Button
        variant="secondary"
        size="sm"
        disabled={waiting || exhausted || sending}
        loading={sending}
        leadingIcon={<RotateCw aria-hidden="true" />}
        onClick={onResend}
      >
        Send a new code
      </Button>
      <p className={styles.note}>
        {exhausted
          ? 'No more new codes can be sent right now. Try again later.'
          : waiting
            ? `You can request a new code in ${formatDuration(secondsLeft)}.`
            : `${String(resendsLeft)} new ${resendsLeft === 1 ? 'code' : 'codes'} left.`}
      </p>
    </div>
  );
}
