import { useEffect, useId, useState } from 'react';
import { CheckCircle2, Send, Smartphone } from 'lucide-react';

import { type Msg91WidgetConfig } from '@/app/configuration/env';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { useVerifyMobileWidget } from '@/hooks/use-contact-verification-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { contactVerificationService } from '@/services/registration/contact-verification-service';
import { type VerificationChannel } from '@/types/contact-verification';

import { OtpForm } from './OtpForm';
import { CONTACT_LABELS, STATUS_BADGES } from './verification-model';

import styles from '../Registration.module.css';

/** MSG91's script and its published fallback host, tried in order. */
const SCRIPT_URLS = [
  'https://verify.msg91.com/otp-provider.js',
  'https://verify.phone91.com/otp-provider.js',
] as const;

/** Must match "OTP Length" in the MSG91 widget settings. */
const OTP_LENGTH = 4;
/** Wait before "Resend code" is offered (MSG91 also enforces its own limit). */
const RESEND_AFTER_SECONDS = 30;

type Callback = (data: unknown) => void;

interface Msg91WidgetOptions {
  widgetId: string;
  tokenAuth: string;
  exposeMethods: boolean;
  success: Callback;
  failure: Callback;
}

declare global {
  interface Window {
    initSendOTP?: (options: Msg91WidgetOptions) => void;
    sendOtp?: (identifier: string, success?: Callback, failure?: Callback) => void;
    retryOtp?: (
      channel: string | null,
      success?: Callback,
      failure?: Callback,
      reqId?: string,
    ) => void;
    verifyOtp?: (otp: string, success?: Callback, failure?: Callback, reqId?: string) => void;
  }
}

function loadScript(url: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`MSG91 widget script failed to load from ${url}`));
    };
    document.head.appendChild(script);
  });
}

let widgetReady: Promise<void> | null = null;

/**
 * Loads MSG91's script once per page and starts the widget with `exposeMethods`, so no MSG91
 * popup is shown: this page calls sendOtp / verifyOtp / retryOtp with its own inputs.
 */
function startWidget(config: Msg91WidgetConfig): Promise<void> {
  widgetReady ??= (async () => {
    let lastError: unknown = new Error('MSG91 widget is not available');
    for (const url of SCRIPT_URLS) {
      try {
        await loadScript(url);
        break;
      } catch (error: unknown) {
        lastError = error;
      }
    }
    if (!window.initSendOTP) {
      widgetReady = null;
      throw lastError;
    }
    window.initSendOTP({
      widgetId: config.widgetId,
      tokenAuth: config.tokenAuth,
      exposeMethods: true,
      success: () => undefined,
      failure: () => undefined,
    });
  })();
  return widgetReady;
}

/** Wraps one of MSG91's callback methods in a promise. */
function call(run: (success: Callback, failure: Callback) => void): Promise<unknown> {
  return new Promise((resolve, reject) => {
    run(resolve, reject);
  });
}

/** MSG91 answers `{ type, message }`; `message` is the request id or the access token. */
function messageOf(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    for (const key of ['message', 'access-token', 'accessToken', 'token', 'reqId']) {
      const value = record[key];
      if (typeof value === 'string' && value.length > 0) return value;
    }
  }
  return null;
}

function providerReason(error: unknown): string | null {
  const text = messageOf(error);
  return text && text.length < 120 ? text : null;
}

function serverErrorMessage(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.code) {
    case 'OTP_INVALID':
      return 'The verification could not be confirmed. Request a new code and try again.';
    case 'VALIDATION_FAILED':
      return 'This is not the mobile number you registered with. Enter that number instead.';
    case 'SERVICE_UNAVAILABLE':
      return 'Mobile verification is not available right now. Please try again later.';
    case 'UNAUTHENTICATED':
      return 'Your registration session has ended. Please register again.';
    default:
      return apiError.userMessage;
  }
}

export interface Msg91MobilePanelProps {
  channel: VerificationChannel;
  widget: Msg91WidgetConfig;
}

/**
 * Mobile verification with our own inputs, MSG91 delivering and checking the code. After MSG91
 * accepts the code it returns an access token; the backend confirms that token with MSG91 and
 * that the verified number is this account's. The page never decides the number is verified.
 */
export function Msg91MobilePanel({ channel, widget }: Msg91MobilePanelProps) {
  const headingId = useId();
  const confirm = useVerifyMobileWidget();
  const [reqId, setReqId] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const label = CONTACT_LABELS.mobile;
  const badge = STATUS_BADGES[channel.status];

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const sendCode = async () => {
    if (sending) return;
    setError(null);
    confirm.reset();
    setSending(true);
    let identifier: string;
    try {
      // The number from the registration form, from the server (the page only has it masked).
      identifier = await contactVerificationService.fetchMobileWidgetTarget();
    } catch (failure: unknown) {
      setError(serverErrorMessage(failure));
      setSending(false);
      return;
    }
    try {
      await startWidget(widget);
      const data = await call((ok, fail) => window.sendOtp?.(identifier, ok, fail));
      setReqId(messageOf(data));
      setSentTo(identifier);
      setResendIn(RESEND_AFTER_SECONDS);
    } catch (failure: unknown) {
      const reason = providerReason(failure);
      setError(`The code could not be sent${reason ? `: ${reason}` : ''}. Please try again.`);
    } finally {
      setSending(false);
    }
  };

  const resendCode = async () => {
    if (sending || resendIn > 0) return;
    setError(null);
    confirm.reset();
    setSending(true);
    try {
      const data = await call((ok, fail) => window.retryOtp?.(null, ok, fail, reqId ?? undefined));
      setReqId(messageOf(data) ?? reqId);
      setResendIn(RESEND_AFTER_SECONDS);
    } catch (failure: unknown) {
      const reason = providerReason(failure);
      setError(`A new code could not be sent${reason ? `: ${reason}` : ''}.`);
    } finally {
      setSending(false);
    }
  };

  const verifyCode = async (otp: string) => {
    setError(null);
    confirm.reset();
    setChecking(true);
    try {
      let token: string | null;
      try {
        const data = await call((ok, fail) =>
          window.verifyOtp?.(otp, ok, fail, reqId ?? undefined),
        );
        token = messageOf(data);
      } catch (failure: unknown) {
        const reason = providerReason(failure);
        setError(`That code is not correct${reason ? ` (${reason})` : ''}. Check it and try again.`);
        throw failure;
      }
      if (!token) {
        setError('The verification could not be completed. Please request a new code.');
        throw new Error('MSG91 returned no access token');
      }
      // Errors from the backend are shown from `confirm.error`.
      return await confirm.mutateAsync(token);
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className={styles.channel} aria-labelledby={headingId}>
      <header className={styles.channelHeader}>
        <Smartphone aria-hidden="true" className={styles.channelIcon} />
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
        {channel.status === 'VERIFIED' ? (
          <p role="status" className={styles.verified}>
            <CheckCircle2 aria-hidden="true" /> {label} verified.
          </p>
        ) : sentTo === null ? (
          <>
            <p>
              We&apos;ll send a {OTP_LENGTH}-digit code to {channel.destination}, the number you
              registered with.
            </p>
            <Button
              loading={sending}
              leadingIcon={<Send aria-hidden="true" />}
              onClick={() => void sendCode()}
            >
              Send code
            </Button>
          </>
        ) : (
          <>
            <p>
              Enter the {OTP_LENGTH}-digit code we sent to {channel.destination}.
            </p>
            <OtpForm
              contactLabel={label}
              length={OTP_LENGTH}
              submitting={checking || confirm.isPending}
              onVerify={verifyCode}
            />
            <p className={styles.muted}>
              {resendIn > 0 ? (
                `You can request a new code in ${String(resendIn)} s.`
              ) : (
                <Button variant="link" loading={sending} onClick={() => void resendCode()}>
                  Resend code
                </Button>
              )}
            </p>
          </>
        )}

        {error !== null && <Alert status="error">{error}</Alert>}
        {confirm.error !== null && (
          <Alert status="error">{serverErrorMessage(confirm.error)}</Alert>
        )}
      </div>
    </section>
  );
}
