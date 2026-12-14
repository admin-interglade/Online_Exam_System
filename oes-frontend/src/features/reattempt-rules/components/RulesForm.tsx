import { type SyntheticEvent, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useNotify } from '@/hooks/use-notify';
import { useSaveReattemptRule } from '@/hooks/use-reattempt';
import { normalizeApiError } from '@/services/api/api-error';
import { type ReattemptRule } from '@/types/reattempt';

import { RULES_CONTENT } from '../content/reattempt-rules-content';
import {
  fieldErrorsFromApi,
  formFromRule,
  inputFromForm,
  type RuleFieldErrors,
  type RuleForm,
  saveErrorText,
  usesLimitedReuse,
  validateRuleForm,
} from '../rules-form-model';

import styles from '../ReattemptRules.module.css';

const COPY = RULES_CONTENT;
const toOptions = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export interface RulesFormProps {
  /** The active rule the form starts from. */
  rule: ReattemptRule;
  /** The exam the rules are for; null is the Level 1 default. */
  examId: string | null;
  canManage: boolean;
}

/** Edits the rule for one scope. Save asks for confirmation; the server decides what changed. */
export function RulesForm({ rule, examId, canManage }: RulesFormProps) {
  const notify = useNotify();
  const save = useSaveReattemptRule();
  const [form, setForm] = useState<RuleForm>(() => formFromRule(rule));
  const [errors, setErrors] = useState<RuleFieldErrors>({});
  const [confirming, setConfirming] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [noChange, setNoChange] = useState(false);

  const set = <K extends keyof RuleForm>(field: K, value: RuleForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setNoChange(false);
  };

  const review = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateRuleForm(form);
    setErrors(found);
    setSaveError(null);
    if (Object.keys(found).length === 0) setConfirming(true);
  };

  const confirm = async () => {
    if (save.isPending) return;
    setConfirming(false);
    try {
      const result = await save.mutateAsync(inputFromForm(form, examId));
      if (result.changed) notify.success(COPY.saved(result.rule.version));
      setNoChange(!result.changed);
    } catch (error: unknown) {
      const apiError = normalizeApiError(error);
      setErrors(fieldErrorsFromApi(apiError));
      setSaveError(saveErrorText(apiError));
    }
  };

  const fields = COPY.fields;
  const disabled = !canManage || save.isPending;
  // Version numbers run per scope: an exam that inherits the level default starts at 1.
  const ownRule = examId ? rule.source === 'EXAM' : rule.source === 'LEVEL';
  const nextVersion = ownRule && rule.version !== null ? rule.version + 1 : null;

  return (
    <Card as="section" aria-label={COPY.settings}>
      <form className={styles.form} onSubmit={review} noValidate>
        {!canManage && <Alert status="info">{COPY.readOnly}</Alert>}
        {saveError && (
          <Alert status="error" title="Not saved">
            {saveError}
          </Alert>
        )}
        {noChange && <Alert status="info">{COPY.noChanges}</Alert>}

        <div className={styles.row}>
          <TextInput
            label={fields.maxAttempts}
            inputMode="numeric"
            value={form.maxAttempts}
            error={errors.maxAttempts}
            helperText={fields.maxAttemptsHelp}
            disabled={disabled}
            onChange={(event) => {
              set('maxAttempts', event.target.value);
            }}
          />
          <TextInput
            label={fields.coolingPeriodDays}
            inputMode="numeric"
            value={form.coolingPeriodDays}
            error={errors.coolingPeriodDays}
            helperText={fields.coolingPeriodHelp}
            disabled={disabled}
            onChange={(event) => {
              set('coolingPeriodDays', event.target.value);
            }}
          />
          <TextInput
            label={fields.minimumGapDays}
            inputMode="numeric"
            value={form.minimumGapDays}
            error={errors.minimumGapDays}
            helperText={fields.minimumGapHelp}
            disabled={disabled}
            onChange={(event) => {
              set('minimumGapDays', event.target.value);
            }}
          />
        </div>

        <RadioGroup
          legend={fields.cycleMode}
          options={toOptions(fields.cycleModes)}
          value={form.eligibilityCycleMode}
          error={errors.eligibilityCycleMode}
          disabled={disabled}
          onChange={(value) => {
            set('eligibilityCycleMode', value as RuleForm['eligibilityCycleMode']);
          }}
        />

        <div className={styles.row}>
          <Toggle
            label={fields.free}
            description={fields.freeHelp}
            checked={form.freeReattempt}
            disabled={disabled}
            onChange={(event) => {
              set('freeReattempt', event.target.checked);
            }}
          />
          <TextInput
            label={fields.fee}
            inputMode="decimal"
            value={form.freeReattempt ? '0' : form.reattemptFee}
            error={errors.reattemptFee}
            disabled={disabled || form.freeReattempt}
            onChange={(event) => {
              set('reattemptFee', event.target.value);
            }}
          />
        </div>

        <RadioGroup
          legend={fields.reusePolicy}
          options={toOptions(fields.reusePolicies)}
          value={form.questionReusePolicy}
          error={errors.questionReusePolicy}
          disabled={disabled}
          onChange={(value) => {
            set('questionReusePolicy', value as RuleForm['questionReusePolicy']);
          }}
        />
        {form.questionReusePolicy === 'EXCLUDE_PREVIOUSLY_SEEN' && (
          <RadioGroup
            legend={fields.fallback}
            options={toOptions(fields.fallbacks)}
            value={form.reuseFallback}
            error={errors.reuseFallback}
            disabled={disabled}
            onChange={(value) => {
              set('reuseFallback', value as RuleForm['reuseFallback']);
            }}
          />
        )}
        {usesLimitedReuse(form) && (
          <TextInput
            label={fields.limit}
            inputMode="numeric"
            value={form.limitedReuseCount}
            error={errors.limitedReuseCount}
            helperText={fields.limitHelp}
            disabled={disabled}
            onChange={(event) => {
              set('limitedReuseCount', event.target.value);
            }}
          />
        )}

        <Toggle
          label={fields.auto}
          description={fields.autoHelp}
          checked={form.autoEligibleAfterFail}
          disabled={disabled}
          onChange={(event) => {
            set('autoEligibleAfterFail', event.target.checked);
          }}
        />

        {canManage && (
          <div className={styles.actions}>
            <Button type="submit" loading={save.isPending}>
              {COPY.save}
            </Button>
          </div>
        )}
      </form>

      <ConfirmDialog
        open={confirming}
        title={COPY.confirm.title}
        description={COPY.confirm.description(
          examId ? COPY.confirm.scopeExam(examId) : COPY.confirm.scopeAll,
          nextVersion,
        )}
        confirmLabel={COPY.confirm.label}
        cancelLabel={COPY.confirm.cancel}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={confirm}
      />
    </Card>
  );
}
