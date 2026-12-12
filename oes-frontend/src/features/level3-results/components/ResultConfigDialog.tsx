import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useSaveResultConfig } from '@/hooks/use-level3-results';
import { type ResultConfig } from '@/types/level3-results';

import {
  CERTIFICATE_RULE_OPTIONS,
  type ConfigErrors,
  configInput,
  type ConfigValues,
  configValues,
  describeResultsFailure,
  type ResultsFailure,
  TIE_BREAKER_OPTIONS,
  validateConfig,
  VISIBILITY_OPTIONS,
} from '../level3-results-model';

import styles from '../Level3Results.module.css';

/** Scoring and publication rules of the Level 3 exam: marks, cut-off, ties, winners, visibility. */
export function ResultConfigDialog({
  examId,
  config,
  readOnly,
  onSaved,
  onClose,
}: {
  examId: string;
  config: ResultConfig;
  readOnly: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const save = useSaveResultConfig(examId);
  const [values, setValues] = useState<ConfigValues>(() => configValues(config));
  const [errors, setErrors] = useState<ConfigErrors>({});
  const [failure, setFailure] = useState<ResultsFailure | null>(null);

  const set = <K extends keyof ConfigValues>(key: K, value: ConfigValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = async () => {
    const next = validateConfig(values);
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setFailure(null);
    try {
      await save.mutateAsync(configInput(values, config));
      onSaved();
      onClose();
    } catch (caught) {
      setFailure(describeResultsFailure(caught, 'config'));
    }
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      preventClose={save.isPending}
      title="Result settings"
      description="Maximum marks, the qualifying cut-off, tie-breaking, winners and who sees the leaderboard."
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button loading={save.isPending} onClick={() => void submit()}>
              Save settings
            </Button>
          )}
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <div className={styles.grid}>
        <TextInput
          label="Maximum marks"
          required
          inputMode="decimal"
          disabled={readOnly}
          value={values.maximumMarks}
          error={errors.maximumMarks}
          onChange={(event) => {
            set('maximumMarks', event.target.value);
          }}
        />
        <TextInput
          label="Qualifying percentage"
          required
          inputMode="decimal"
          disabled={readOnly}
          value={values.qualifyingPercentage}
          error={errors.qualifyingPercentage}
          onChange={(event) => {
            set('qualifyingPercentage', event.target.value);
          }}
        />
        <TextInput
          label="Result entry opens"
          type="datetime-local"
          disabled={readOnly}
          value={values.resultEntryOpensAt}
          error={errors.resultEntryOpensAt}
          onChange={(event) => {
            set('resultEntryOpensAt', event.target.value);
          }}
        />
        <TextInput
          label="Result entry closes"
          type="datetime-local"
          disabled={readOnly}
          value={values.resultEntryClosesAt}
          error={errors.resultEntryClosesAt}
          onChange={(event) => {
            set('resultEntryClosesAt', event.target.value);
          }}
        />
        <Select
          label="Tie-breaker"
          options={TIE_BREAKER_OPTIONS}
          value={values.tieBreaker}
          disabled={readOnly}
          onChange={(value) => {
            if (value) set('tieBreaker', value as ConfigValues['tieBreaker']);
          }}
        />
        <Select
          label="Leaderboard visible to"
          options={VISIBILITY_OPTIONS}
          value={values.leaderboardVisibility}
          disabled={readOnly}
          onChange={(value) => {
            if (value) set('leaderboardVisibility', value as ConfigValues['leaderboardVisibility']);
          }}
        />
        <TextInput
          label="Winner positions"
          inputMode="numeric"
          disabled={readOnly}
          value={values.winnerCount}
          error={errors.winnerCount}
          onChange={(event) => {
            set('winnerCount', event.target.value);
          }}
        />
        <TextInput
          label="Runner-up positions"
          inputMode="numeric"
          disabled={readOnly}
          value={values.runnerUpCount}
          error={errors.runnerUpCount}
          onChange={(event) => {
            set('runnerUpCount', event.target.value);
          }}
        />
        <Select
          label="Certificates for"
          options={CERTIFICATE_RULE_OPTIONS}
          value={values.certificateTypes}
          disabled={readOnly}
          onChange={(value) => {
            if (value) set('certificateTypes', value as ConfigValues['certificateTypes']);
          }}
        />
        <Checkbox
          label="Allow importing only the valid rows"
          description="When a file has errors, the valid rows can still be imported."
          disabled={readOnly}
          checked={values.allowPartialImport}
          onChange={(event) => {
            set('allowPartialImport', event.target.checked);
          }}
        />
      </div>
    </Modal>
  );
}
