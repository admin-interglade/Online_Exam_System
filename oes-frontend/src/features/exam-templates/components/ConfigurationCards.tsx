import { Card } from '@/components/common/Card';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import {
  type ExamTemplateOptions,
  type NavigationMode,
  type ProgressionType,
  type TemplateLimits,
  type TemplateType,
} from '@/types/exam-templates';

import {
  NAVIGATION_LABEL,
  NAVIGATION_SUMMARY,
  PROGRESSION_LABEL,
  TYPE_LABEL,
} from '../template-labels';
import { type FieldErrors, fieldId, type TemplateValues } from '../template-model';

import styles from '../ExamTemplates.module.css';

export interface CardProps {
  values: TemplateValues;
  errors: FieldErrors;
  readOnly: boolean;
  onChange: (patch: Partial<TemplateValues>) => void;
}

interface Choice {
  readonly id: string;
  readonly name: string;
}

/**
 * The backend's options, plus the saved value when it is no longer offered (an inactive
 * category or level), so a stored choice is always shown with its name.
 */
function withSaved(options: readonly Choice[], saved: Choice | null) {
  const all =
    saved && !options.some((item) => item.id === saved.id) ? [...options, saved] : options;
  return all.map((item) => ({ value: item.id, label: item.name }));
}

export function BasicInfoCard({
  values,
  errors,
  readOnly,
  onChange,
  options,
  limits,
  saved,
  onLevelChange,
}: CardProps & {
  options: ExamTemplateOptions;
  limits: TemplateLimits;
  /** Category and level of the saved version, when there is one. */
  saved: { category: Choice; level: Choice } | null;
  onLevelChange: (examLevelId: string | null) => void;
}) {
  return (
    <Card as="section" aria-label="Basic information" title="Basic information">
      <div className={styles.fields}>
        <TextInput
          label="Template name"
          required
          id={fieldId('name')}
          maxLength={limits.name}
          autoComplete="off"
          className={styles.full}
          disabled={readOnly}
          value={values.name}
          error={errors.name}
          onChange={(event) => {
            onChange({ name: event.target.value });
          }}
        />
        <Select
          label="Exam category"
          required
          id={fieldId('categoryId')}
          disabled={readOnly}
          options={withSaved(options.categories, saved?.category ?? null)}
          placeholder="Choose a category"
          emptyText="No active categories"
          value={values.categoryId}
          error={errors.categoryId}
          onChange={(categoryId) => {
            onChange({ categoryId });
          }}
        />
        <Select
          label="Exam level"
          required
          id={fieldId('examLevelId')}
          disabled={readOnly}
          options={withSaved(options.levels, saved?.level ?? null)}
          placeholder="Choose a level"
          emptyText="No active levels"
          value={values.examLevelId}
          error={errors.examLevelId}
          onChange={onLevelChange}
        />
        <RadioGroup
          legend="Template type"
          required
          name={fieldId('templateType')}
          disabled={readOnly}
          orientation="horizontal"
          className={styles.full}
          options={options.templateTypes.map((type) => ({ value: type, label: TYPE_LABEL[type] }))}
          helperText="Practice templates are for practice tests; actual exam templates are for the competition."
          value={values.templateType}
          error={errors.templateType}
          onChange={(type) => {
            onChange({ templateType: type as TemplateType });
          }}
        />
      </div>
    </Card>
  );
}

export function DurationNavigationCard({
  values,
  errors,
  readOnly,
  onChange,
  options,
}: CardProps & { options: ExamTemplateOptions }) {
  return (
    <Card as="section" aria-label="Duration and navigation" title="Duration and navigation">
      <div className={styles.column}>
        <TextInput
          label="Exam duration (minutes)"
          required
          id={fieldId('durationMinutes')}
          inputMode="numeric"
          autoComplete="off"
          disabled={readOnly}
          helperText="The time allowed for the whole exam. Section durations are set per section."
          value={values.durationMinutes}
          error={errors.durationMinutes}
          onChange={(event) => {
            onChange({ durationMinutes: event.target.value });
          }}
        />
        <RadioGroup
          legend="Navigation"
          required
          name={fieldId('navigationMode')}
          disabled={readOnly}
          options={options.navigationModes.map((mode) => ({
            value: mode,
            label: NAVIGATION_LABEL[mode],
          }))}
          value={values.navigationMode}
          error={errors.navigationMode}
          onChange={(mode) => {
            onChange({ navigationMode: mode as NavigationMode });
          }}
        />
        <p className={styles.muted} role="status">
          {values.navigationMode
            ? `${NAVIGATION_SUMMARY[values.navigationMode]} The exam system applies this rule and the timing during the exam.`
            : 'Choose a navigation mode to see how students move between sections.'}
        </p>
      </div>
    </Card>
  );
}

export function MarkingCard({ values, errors, readOnly, onChange }: CardProps) {
  return (
    <Card
      as="section"
      aria-label="Marking"
      title="Marking"
      description="Marks per question are set in each section."
    >
      <div className={styles.column}>
        <Toggle
          label="Negative marking"
          description="Deduct marks for each wrong answer."
          disabled={readOnly}
          checked={values.negativeEnabled}
          onChange={(event) => {
            onChange({ negativeEnabled: event.target.checked });
          }}
        />
        {values.negativeEnabled && (
          <TextInput
            label="Marks deducted for each wrong answer"
            required
            id={fieldId('negativeMarks')}
            inputMode="decimal"
            autoComplete="off"
            disabled={readOnly}
            value={values.negativeMarks}
            error={errors.negativeMarks}
            onChange={(event) => {
              onChange({ negativeMarks: event.target.value });
            }}
          />
        )}
      </div>
    </Card>
  );
}

export function PassingCard({
  values,
  errors,
  readOnly,
  onChange,
  options,
}: CardProps & { options: ExamTemplateOptions }) {
  const requirement = values.progressionType;
  return (
    <Card
      as="section"
      aria-label="Passing criteria"
      title="Passing criteria"
      description="Set an overall percentage, section minimum scores (in each section), or both. An actual exam needs at least one to be published."
    >
      <div className={styles.column}>
        <TextInput
          label="Overall passing percentage"
          id={fieldId('passPercentage')}
          inputMode="decimal"
          autoComplete="off"
          suffix="%"
          disabled={readOnly}
          helperText="Optional. From 0 to 100."
          value={values.passPercentage}
          error={errors.passPercentage}
          onChange={(event) => {
            onChange({ passPercentage: event.target.value });
          }}
        />
        <RadioGroup
          legend="Progression to the next level"
          disabled={readOnly}
          options={options.progressionTypes.map((type) => ({
            value: type,
            label: PROGRESSION_LABEL[type],
          }))}
          helperText="The requirement is stored with the template. The exam system decides who progresses; nothing is calculated on this screen."
          value={requirement}
          onChange={(type) => {
            onChange({ progressionType: type as ProgressionType });
          }}
        />
        {requirement !== 'NONE' && (
          <TextInput
            label={requirement === 'RANK' ? 'Qualifying rank' : 'Qualifying percentile'}
            required
            id={fieldId('progressionValue')}
            inputMode={requirement === 'RANK' ? 'numeric' : 'decimal'}
            autoComplete="off"
            disabled={readOnly}
            helperText={
              requirement === 'RANK'
                ? 'Students at this rank or better qualify.'
                : 'Students at or above this percentile qualify.'
            }
            value={values.progressionValue}
            error={errors.progressionValue}
            onChange={(event) => {
              onChange({ progressionValue: event.target.value });
            }}
          />
        )}
      </div>
    </Card>
  );
}
