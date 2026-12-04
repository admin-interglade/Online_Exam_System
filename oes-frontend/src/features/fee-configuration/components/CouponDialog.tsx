import { type SyntheticEvent, useId, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useSaveCoupon } from '@/hooks/use-fee-configuration';
import { normalizeApiError } from '@/services/api/api-error';
import { type ConfigStatus, type Coupon, type DiscountType } from '@/types/fee-configuration';

import {
  type CouponField,
  type CouponForm,
  couponFormFrom,
  couponInputFrom,
  DISCOUNT_TYPE_OPTIONS,
  type FieldErrors,
  fieldErrorsFrom,
  formatDiscount,
  formatInstant,
  saveErrorText,
  STATUS_OPTIONS,
  STATUS_TEXT,
  validateCouponForm,
} from '../fee-model';
import { ReviewList } from './ReviewList';

import styles from '../FeeConfiguration.module.css';

const FIELDS: readonly CouponField[] = [
  'code',
  'discountType',
  'discountValue',
  'validFrom',
  'validTo',
  'usageLimit',
  'schoolIds',
  'status',
];

export interface CouponDialogProps {
  coupon: Coupon | null;
  /** Schools that can be chosen as a restriction; null while unavailable. */
  schools: ReadonlyArray<{ value: string; label: string }> | null;
  onClose: () => void;
  onSaved: () => void;
}

/** Create or edit a coupon: form, then a review step, then save. */
export function CouponDialog({ coupon, schools, onClose, onSaved }: CouponDialogProps) {
  const save = useSaveCoupon();
  const formId = useId();
  const [form, setForm] = useState<CouponForm>(() => couponFormFrom(coupon));
  const [errors, setErrors] = useState<FieldErrors<CouponField>>({});
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [saveError, setSaveError] = useState<string | null>(null);

  // Keep restrictions to schools that aren't in the loaded list, shown by id.
  const schoolOptions = [
    ...(schools ?? []),
    ...form.schoolIds
      .filter((id) => !(schools ?? []).some((option) => option.value === id))
      .map((id) => ({ value: id, label: id })),
  ];
  const schoolName = (id: string) =>
    schoolOptions.find((option) => option.value === id)?.label ?? id;

  const set = <K extends CouponField>(field: K, value: CouponForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const review = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateCouponForm(form);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      setSaveError(null);
      setStep('review');
    }
  };

  const confirm = () => {
    if (save.isPending) return;
    save.mutate(
      { id: coupon?.id ?? null, input: couponInputFrom(form) },
      {
        onSuccess: onSaved,
        onError: (failure) => {
          const apiError = normalizeApiError(failure);
          setErrors(fieldErrorsFrom(apiError, FIELDS));
          setSaveError(saveErrorText(apiError, 'coupon'));
          setStep('edit');
        },
      },
    );
  };

  const input = couponInputFrom(form);
  const title = coupon ? 'Edit coupon' : 'Create coupon';

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={save.isPending}
      title={step === 'review' ? 'Review and save' : title}
      description={
        step === 'review'
          ? 'Check the details. Saving is recorded in the audit log. The system checks eligibility and the final discount for each student.'
          : 'Discounts are calculated by the system from the applicable fee; a discount never exceeds the payable amount.'
      }
      footer={
        step === 'edit' ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form={formId}>
              Review changes
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => {
                setStep('edit');
              }}
            >
              Back to edit
            </Button>
            <Button loading={save.isPending} onClick={confirm}>
              {coupon ? 'Save changes' : 'Create coupon'}
            </Button>
          </>
        )
      }
    >
      {saveError && (
        <Alert status="error" title="Not saved">
          {saveError}
        </Alert>
      )}
      {step === 'review' ? (
        <ReviewList
          rows={[
            { label: 'Code', value: input.code },
            {
              label: 'Discount',
              value: formatDiscount({ ...input, currency: coupon?.currency ?? null }),
            },
            { label: 'Valid from', value: formatInstant(input.validFrom) },
            { label: 'Valid to', value: formatInstant(input.validTo) },
            {
              label: 'Usage limit',
              value: input.usageLimit === null ? 'Unlimited' : String(input.usageLimit),
            },
            {
              label: 'Schools',
              value:
                input.schoolIds.length === 0
                  ? 'All schools'
                  : input.schoolIds.map(schoolName).join(', '),
            },
            { label: 'Status', value: STATUS_TEXT[input.status].label },
          ]}
        />
      ) : (
        <form id={formId} className={styles.form} onSubmit={review} noValidate>
          <TextInput
            label="Coupon code"
            required
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={32}
            value={form.code}
            error={errors.code}
            helperText="Students enter this code. Letters are saved in capitals."
            onChange={(event) => {
              set('code', event.target.value.toUpperCase());
            }}
          />
          <div className={styles.pair}>
            <Select
              label="Discount type"
              options={DISCOUNT_TYPE_OPTIONS}
              value={form.discountType}
              onChange={(value) => {
                set('discountType', (value ?? 'PERCENTAGE') as DiscountType);
              }}
            />
            <TextInput
              label={form.discountType === 'PERCENTAGE' ? 'Discount (%)' : 'Discount amount'}
              required
              inputMode="decimal"
              value={form.discountValue}
              error={errors.discountValue}
              onChange={(event) => {
                set('discountValue', event.target.value);
              }}
            />
          </div>
          <div className={styles.pair}>
            <TextInput
              label="Valid from"
              type="datetime-local"
              required
              value={form.validFrom}
              error={errors.validFrom}
              onChange={(event) => {
                set('validFrom', event.target.value);
              }}
            />
            <TextInput
              label="Valid to"
              type="datetime-local"
              required
              value={form.validTo}
              error={errors.validTo}
              onChange={(event) => {
                set('validTo', event.target.value);
              }}
            />
          </div>
          <TextInput
            label="Usage limit"
            inputMode="numeric"
            value={form.usageLimit}
            error={errors.usageLimit}
            helperText="Total number of times the coupon can be used. Leave empty for unlimited."
            onChange={(event) => {
              set('usageLimit', event.target.value);
            }}
          />
          <MultiSelect
            label="Restrict to schools"
            options={schoolOptions}
            value={form.schoolIds}
            searchable
            placeholder="All schools"
            helperText={
              schools === null
                ? 'The school list could not be loaded; existing restrictions are kept.'
                : 'Leave empty to allow students from every school.'
            }
            error={errors.schoolIds}
            onChange={(value) => {
              set('schoolIds', value);
            }}
          />
          <Select
            label="Status"
            options={STATUS_OPTIONS}
            value={form.status}
            onChange={(value) => {
              set('status', (value ?? 'ACTIVE') as ConfigStatus);
            }}
          />
        </form>
      )}
    </Modal>
  );
}
