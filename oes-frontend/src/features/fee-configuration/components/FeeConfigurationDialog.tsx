import { type SyntheticEvent, useId, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useSaveFeeConfiguration } from '@/hooks/use-fee-configuration';
import { normalizeApiError } from '@/services/api/api-error';
import { type ConfigStatus, type FeeConfiguration } from '@/types/fee-configuration';

import {
  type FeeField,
  type FeeForm,
  feeFormFrom,
  feeInputFrom,
  type FieldErrors,
  fieldErrorsFrom,
  formatDate,
  formatMoney,
  saveErrorText,
  STATUS_OPTIONS,
  STATUS_TEXT,
  validateFeeForm,
} from '../fee-model';
import { ReviewList } from './ReviewList';

import styles from '../FeeConfiguration.module.css';

const FIELDS: readonly FeeField[] = [
  'categoryId',
  'examCycleId',
  'registrationFee',
  'reattemptFee',
  'effectiveFrom',
  'effectiveTo',
  'status',
];

export interface FeeConfigurationDialogProps {
  /** The configuration being edited; null to add a new one. */
  fee: FeeConfiguration | null;
  categories: ReadonlyArray<{ value: string; label: string }>;
  /** Shown for amounts in the review step (the backend sets the currency). */
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Add or edit a fee configuration: form, then a review step, then save. */
export function FeeConfigurationDialog(props: FeeConfigurationDialogProps) {
  const { fee, categories, currency, onClose, onSaved } = props;
  const save = useSaveFeeConfiguration();
  const formId = useId();
  const [form, setForm] = useState<FeeForm>(() => feeFormFrom(fee));
  const [errors, setErrors] = useState<FieldErrors<FeeField>>({});
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [saveError, setSaveError] = useState<string | null>(null);

  const categoryOptions =
    form.categoryId && !categories.some((option) => option.value === form.categoryId)
      ? [...categories, { value: form.categoryId, label: fee?.categoryName ?? form.categoryId }]
      : categories;
  const categoryLabel =
    categoryOptions.find((option) => option.value === form.categoryId)?.label ?? form.categoryId;

  const set = <K extends FeeField>(field: K, value: FeeForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const review = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateFeeForm(form);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      setSaveError(null);
      setStep('review');
    }
  };

  const confirm = () => {
    if (save.isPending) return;
    save.mutate(
      { id: fee?.id ?? null, input: feeInputFrom(form) },
      {
        onSuccess: onSaved,
        onError: (failure) => {
          const apiError = normalizeApiError(failure);
          setErrors(fieldErrorsFrom(apiError, FIELDS));
          setSaveError(saveErrorText(apiError, 'fee'));
          setStep('edit');
        },
      },
    );
  };

  const input = feeInputFrom(form);
  const title = fee ? 'Edit fee configuration' : 'Add fee configuration';

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={save.isPending}
      title={step === 'review' ? 'Review and save' : title}
      description={
        step === 'review'
          ? 'Check the details. Saving applies them to new payments and is recorded in the audit log. Existing payments keep their amounts.'
          : 'Fees apply to new registrations in this category and exam cycle during the effective dates.'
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
              {fee ? 'Save changes' : 'Add configuration'}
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
            { label: 'Category', value: categoryLabel },
            { label: 'Exam cycle', value: input.examCycleId },
            { label: 'Registration fee', value: formatMoney(input.registrationFee, currency) },
            { label: 'Re-attempt fee', value: formatMoney(input.reattemptFee, currency) },
            { label: 'Effective from', value: formatDate(input.effectiveFrom) },
            {
              label: 'Effective to',
              value: input.effectiveTo ? formatDate(input.effectiveTo) : 'No end date',
            },
            { label: 'Status', value: STATUS_TEXT[input.status].label },
          ]}
        />
      ) : (
        <form id={formId} className={styles.form} onSubmit={review} noValidate>
          <Select
            label="Category"
            required
            options={categoryOptions}
            value={form.categoryId || null}
            placeholder="Choose a category"
            error={errors.categoryId}
            onChange={(value) => {
              set('categoryId', value ?? '');
            }}
          />
          <TextInput
            label="Exam cycle ID"
            required
            value={form.examCycleId}
            error={errors.examCycleId}
            helperText="As defined for the exam cycle, e.g. CYCLE-01."
            maxLength={64}
            onChange={(event) => {
              set('examCycleId', event.target.value);
            }}
          />
          <div className={styles.pair}>
            <TextInput
              label={`Registration fee (${currency})`}
              required
              inputMode="decimal"
              value={form.registrationFee}
              error={errors.registrationFee}
              onChange={(event) => {
                set('registrationFee', event.target.value);
              }}
            />
            <TextInput
              label={`Re-attempt fee (${currency})`}
              required
              inputMode="decimal"
              value={form.reattemptFee}
              error={errors.reattemptFee}
              onChange={(event) => {
                set('reattemptFee', event.target.value);
              }}
            />
          </div>
          <p className={styles.hint}>Amounts before tax; taxes are applied by the system.</p>
          <div className={styles.pair}>
            <TextInput
              label="Effective from"
              type="date"
              required
              value={form.effectiveFrom}
              error={errors.effectiveFrom}
              onChange={(event) => {
                set('effectiveFrom', event.target.value);
              }}
            />
            <TextInput
              label="Effective to"
              type="date"
              value={form.effectiveTo}
              error={errors.effectiveTo}
              helperText="Leave empty for no end date."
              onChange={(event) => {
                set('effectiveTo', event.target.value);
              }}
            />
          </div>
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
