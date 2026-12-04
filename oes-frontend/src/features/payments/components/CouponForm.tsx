import { type SyntheticEvent, useId, useState } from 'react';
import { TicketPercent, X } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { type CouponQuote } from '@/types/payments';

import { COUPON_MAX_LENGTH, couponInputError, formatAmount } from '../payment-model';

import styles from '../Payments.module.css';

export interface CouponFormProps {
  applied: CouponQuote | null;
  /** Set right after a successful validation, for the confirmation message. */
  justApplied: CouponQuote | null;
  currency: string;
  validating: boolean;
  /** The backend's rejection, as display copy. */
  error: string | null;
  /** True while a payment is in progress: the coupon can't change then. */
  disabled: boolean;
  onApply: (couponCode: string) => void;
  onRemove: () => void;
}

/** Optional coupon. The backend decides eligibility and the discount; this only sends the code. */
export function CouponForm(props: CouponFormProps) {
  const { applied, justApplied, currency, validating, error, disabled, onApply, onRemove } = props;
  const [code, setCode] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const formId = useId();
  // Clear the box once the backend accepts a code (state adjusted during render, no effect).
  const [accepted, setAccepted] = useState(justApplied);
  if (justApplied !== accepted) {
    setAccepted(justApplied);
    if (justApplied) setCode('');
  }

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (validating || disabled) return;
    const trimmed = code.trim();
    const problem = couponInputError(trimmed);
    setInputError(problem);
    if (!problem) onApply(trimmed);
  };

  return (
    <section className={styles.coupon} aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`} className={styles.couponTitle}>
        Have a coupon?
      </h3>
      {applied && (
        <div className={styles.appliedCoupon}>
          <TicketPercent aria-hidden="true" />
          <span>
            Using coupon <strong>{applied.couponCode}</strong>
          </span>
          <Button
            variant="tertiary"
            size="sm"
            disabled={disabled || validating}
            leadingIcon={<X aria-hidden="true" />}
            onClick={onRemove}
          >
            Remove coupon
          </Button>
        </div>
      )}
      <form className={styles.couponForm} onSubmit={submit} noValidate>
        <TextInput
          label={applied ? 'Use a different coupon code' : 'Coupon code'}
          name="couponCode"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={COUPON_MAX_LENGTH + 1}
          value={code}
          disabled={disabled}
          error={inputError ?? error ?? undefined}
          onChange={(event) => {
            setCode(event.target.value);
            setInputError(null);
          }}
          className={styles.couponInput}
        />
        <Button
          type="submit"
          variant="secondary"
          loading={validating}
          disabled={disabled || validating}
        >
          {validating ? 'Checking coupon…' : 'Apply Coupon'}
        </Button>
      </form>
      {justApplied && !error && (
        <Alert status="success" title="Coupon applied">
          {justApplied.discountAmount > 0
            ? `You save ${formatAmount(justApplied.discountAmount, currency)}. New total: ${formatAmount(justApplied.totalAmount, currency)}.`
            : `New total: ${formatAmount(justApplied.totalAmount, currency)}.`}
        </Alert>
      )}
    </section>
  );
}
