import { type CouponQuote, type RegistrationFee } from '@/types/payments';

import { formatAmount } from '../payment-model';

import styles from '../Payments.module.css';

export interface FeeBreakdownProps {
  fee: RegistrationFee;
  /** The backend's revised amounts for the applied coupon, if any. */
  coupon: CouponQuote | null;
}

/**
 * The fee exactly as the backend calculated it. With a coupon applied, the discount and total
 * come from the coupon response. Nothing is added up or recalculated here.
 */
export function FeeBreakdown({ fee, coupon }: FeeBreakdownProps) {
  const money = (amount: number) => formatAmount(amount, fee.currency);
  const discount = coupon ? coupon.discountAmount : fee.discountAmount;
  const total = coupon ? coupon.totalAmount : fee.totalAmount;

  return (
    <dl className={styles.breakdown} aria-label="Fee breakdown">
      <div className={styles.line}>
        <dt>Registration fee</dt>
        <dd>{money(fee.baseAmount)}</dd>
      </div>
      <div className={styles.line}>
        <dt>Taxes</dt>
        <dd>{fee.taxAmount === null ? 'Not applicable' : money(fee.taxAmount)}</dd>
      </div>
      <div className={styles.line}>
        <dt>
          Discount
          {coupon && <span className={styles.couponTag}> ({coupon.couponCode})</span>}
        </dt>
        <dd className={discount ? styles.discount : undefined}>
          {discount ? `− ${money(discount)}` : 'None'}
        </dd>
      </div>
      <div className={styles.totalLine}>
        <dt>Total amount</dt>
        <dd>{money(total)}</dd>
        <dd className={styles.currencyCode}>
          <span className="srOnly">Currency: </span>
          {fee.currency}
        </dd>
      </div>
    </dl>
  );
}
