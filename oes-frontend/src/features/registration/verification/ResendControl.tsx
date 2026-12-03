import { RotateCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { useSecondsLeft } from '@/hooks/use-seconds-left';

import { formatDuration } from './verification-model';

import styles from '../Registration.module.css';

export interface ResendControlProps {
  /** From the server: 0 = now, null = not possible. */
  resendAvailableInSeconds: number | null;
  resendsRemaining: number;
  receivedAt: number;
  sending: boolean;
  /** "Resend code", or "Send again" after a failed delivery. */
  label?: string;
  onResend: () => void;
}

/**
 * Resend button that stays disabled through the server's cooldown and says how long is left.
 * The countdown is display only; the backend rejects early or excess resends regardless.
 */
export function ResendControl({
  resendAvailableInSeconds,
  resendsRemaining,
  receivedAt,
  sending,
  label = 'Resend code',
  onResend,
}: ResendControlProps) {
  const secondsLeft = useSecondsLeft(resendAvailableInSeconds, receivedAt);
  if (resendAvailableInSeconds === null || secondsLeft === null) return null;
  const waiting = secondsLeft > 0;

  return (
    <div className={styles.resend}>
      <Button
        variant="secondary"
        size="sm"
        disabled={waiting}
        loading={sending}
        leadingIcon={<RotateCw aria-hidden="true" />}
        onClick={onResend}
      >
        {label}
      </Button>
      <p className={styles.note}>
        {waiting ? `You can request a new code in ${formatDuration(secondsLeft)}. ` : ''}
        {resendsRemaining > 0
          ? `${String(resendsRemaining)} new ${resendsRemaining === 1 ? 'code' : 'codes'} left.`
          : null}
      </p>
    </div>
  );
}
