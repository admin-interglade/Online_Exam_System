import { useCallback, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { paymentService } from '@/services/payments/payment-service';
import { type CouponQuote } from '@/types/payments';

import { couponErrorText } from './payment-model';

/**
 * The applied coupon. Only the backend's answer is kept: the discount and total come from
 * validate-coupon, never from the browser. An invalid replacement leaves the previous coupon in
 * place; removing it returns to the fee from the backend. One validation at a time.
 */
export function useCoupon(examCycleId: string | null = null) {
  const [applied, setApplied] = useState<CouponQuote | null>(null);
  const inFlight = useRef(false);
  const mutation = useMutation({
    mutationFn: (couponCode: string) => paymentService.validateCoupon(couponCode, examCycleId),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: (quote) => setApplied(quote),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const { mutate, reset } = mutation;

  const apply = useCallback(
    (couponCode: string) => {
      if (inFlight.current) return;
      inFlight.current = true;
      mutate(couponCode);
    },
    [mutate],
  );

  const remove = useCallback(() => {
    setApplied(null);
    reset();
  }, [reset]);

  return {
    applied,
    apply,
    remove,
    validating: mutation.isPending,
    error: mutation.error ? couponErrorText(mutation.error) : null,
    justApplied: mutation.isSuccess ? applied : null,
  };
}
