import { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';

import { sanitizeOtp, validateOtp } from './verification-model';

import styles from '../Registration.module.css';

export interface OtpFormProps {
  /** Names the contact method, e.g. "Email address", for the accessible form name. */
  contactLabel: string;
  length: number;
  submitting: boolean;
  /** Resolves on success; rejects with an ApiError (shown by the parent). */
  onVerify: (otp: string) => Promise<unknown>;
}

/**
 * One numeric field for the whole code: easy to paste into, autofilled from SMS on phones
 * (`one-time-code`), and read as one value by screen readers.
 */
export function OtpForm({ contactLabel, length, submitting, onVerify }: OtpFormProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [touched, setTouched] = useState(false);

  return (
    <form
      noValidate
      aria-label={`Verify ${contactLabel.toLowerCase()}`}
      className={styles.otpForm}
      onSubmit={(event) => {
        event.preventDefault();
        if (submitting) return;
        const problem = validateOtp(code, length);
        setTouched(true);
        setError(problem);
        if (problem) return;
        onVerify(code).catch(() => {
          // The parent shows the server's verdict; select the code so it is easy to retype.
          setCode('');
        });
      }}
    >
      <TextInput
        label={`${String(length)}-digit code`}
        name="otp"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder={'0'.repeat(length)}
        prefix={<KeyRound aria-hidden="true" />}
        value={code}
        error={touched ? error : undefined}
        required
        className={styles.otpInput}
        onChange={(event) => {
          const next = sanitizeOtp(event.target.value, length);
          setCode(next);
          if (touched) setError(validateOtp(next, length));
        }}
      />
      <Button type="submit" loading={submitting} leadingIcon={<ShieldCheck aria-hidden="true" />}>
        {submitting ? 'Verifying…' : 'Verify'}
      </Button>
    </form>
  );
}
