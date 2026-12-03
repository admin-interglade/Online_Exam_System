import { useEffect, useId } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, Mail, Send, Smartphone } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { useResendOtp, useSendOtp, useVerifyOtp } from '@/hooks/use-contact-verification-queries';
import { useSecondsLeft } from '@/hooks/use-seconds-left';
import { type OtpPolicySummary, type VerificationChannel } from '@/types/contact-verification';

import { OtpForm } from './OtpForm';
import { ResendControl } from './ResendControl';
import {
  CONTACT_LABELS,
  describeValidity,
  formatDuration,
  isStuck,
  STATUS_BADGES,
  verificationErrorMessage,
} from './verification-model';

import styles from '../Registration.module.css';

export interface ContactChannelPanelProps {
  channel: VerificationChannel;
  policy: OtpPolicySummary;
  /** When the status response arrived (ms), the base for the server's relative durations. */
  receivedAt: number;
  /** Asks for fresh server state, e.g. when the expiry countdown reaches zero. */
  onStale: () => void;
}

/** One contact method: its status, the code form, resend, and errors in our own words. */
export function ContactChannelPanel({
  channel,
  policy,
  receivedAt,
  onStale,
}: ContactChannelPanelProps) {
  const headingId = useId();
  const send = useSendOtp();
  const resend = useResendOtp();
  const verify = useVerifyOtp();
  const label = CONTACT_LABELS[channel.type];
  const badge = STATUS_BADGES[channel.status];
  const expiresIn = useSecondsLeft(channel.expiresInSeconds, receivedAt);
  const isPending = channel.status === 'PENDING';

  // When the code runs out on screen, fetch the server's verdict instead of guessing it.
  useEffect(() => {
    if (isPending && expiresIn === 0) onStale();
  }, [isPending, expiresIn, onStale]);

  const lastError = verify.error ?? resend.error ?? send.error;
  const busy = send.isPending || resend.isPending || verify.isPending;
  const Icon = channel.type === 'email' ? Mail : Smartphone;

  const resetErrors = () => {
    send.reset();
    resend.reset();
    verify.reset();
  };
  const requestNewCode = () => {
    if (!channel.verificationId || busy) return;
    resetErrors();
    resend.mutate(channel.verificationId);
  };

  return (
    <section className={styles.channel} aria-labelledby={headingId}>
      <header className={styles.channelHeader}>
        <Icon aria-hidden="true" className={styles.channelIcon} />
        <div>
          <h2 id={headingId} className={styles.channelTitle}>
            {label}
          </h2>
          <p className={styles.muted}>{channel.destination}</p>
        </div>
        <Badge tone={badge.tone} dot>
          {badge.label}
        </Badge>
      </header>

      <div className={styles.channelBody}>
        {channel.status === 'VERIFIED' && (
          <p role="status" className={styles.verified}>
            <CheckCircle2 aria-hidden="true" /> {label} verified.
          </p>
        )}

        {channel.status === 'NOT_SENT' && (
          <>
            <p>
              We&apos;ll send a {policy.otpLength}-digit code to {channel.destination}. It is valid
              for {describeValidity(policy.ttlSeconds)}.
            </p>
            <Button
              loading={send.isPending}
              leadingIcon={<Send aria-hidden="true" />}
              onClick={() => {
                if (busy) return;
                resetErrors();
                send.mutate(channel.type);
              }}
            >
              Send code
            </Button>
          </>
        )}

        {isPending && (
          <>
            <p>
              Enter the code we sent to {channel.destination}.{' '}
              {expiresIn !== null && expiresIn > 0
                ? `It expires in ${formatDuration(expiresIn)}.`
                : `Codes are valid for ${describeValidity(policy.ttlSeconds)}.`}
            </p>
            <OtpForm
              contactLabel={label}
              length={policy.otpLength}
              submitting={verify.isPending}
              onVerify={(otp) => {
                resetErrors();
                return verify.mutateAsync({ verificationId: channel.verificationId ?? '', otp });
              }}
            />
          </>
        )}

        {channel.status === 'EXPIRED' && (
          <p>This code has expired. Request a new code to continue.</p>
        )}
        {channel.failureReason === 'ATTEMPTS_EXCEEDED' && (
          <p>Too many incorrect attempts for this code. Request a new code to continue.</p>
        )}
        {channel.failureReason === 'DELIVERY_FAILED' && (
          <p>We couldn&apos;t send the code to {channel.destination}. Please try again.</p>
        )}

        {lastError !== null && (
          <Alert status="error">{verificationErrorMessage(lastError, channel)}</Alert>
        )}

        {channel.status !== 'VERIFIED' && channel.status !== 'NOT_SENT' && (
          <ResendControl
            resendAvailableInSeconds={channel.resendAvailableInSeconds}
            resendsRemaining={channel.resendsRemaining}
            receivedAt={receivedAt}
            sending={resend.isPending}
            label={channel.failureReason === 'DELIVERY_FAILED' ? 'Send again' : 'Resend code'}
            onResend={requestNewCode}
          />
        )}

        {isStuck(channel) && (
          <Alert status="warning" title="No new codes left">
            You have used all {policy.maxResends} new codes for this contact detail.{' '}
            <Link to={ROUTES.CONTACT}>Contact support</Link> to finish verification.
          </Alert>
        )}
      </div>
    </section>
  );
}
