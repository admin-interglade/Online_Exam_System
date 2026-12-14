import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { IconButton } from '@/components/buttons/IconButton';
import { Card } from '@/components/common/Card';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import {
  type ExamTemplateOptions,
  MAX_PRECISION,
  MAX_RESUMES_LIMIT,
  MAX_VIOLATIONS_LIMIT,
  type MultipleChoiceScoring,
  type NavigationMode,
  NEXT_LEVEL_MAX_LENGTH,
  type ProctoringAction,
  type ProgressionType,
  type TemplateLimits,
  type TemplateType,
  TIE_BREAKERS,
  type TieBreaker,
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

/** How often and from where a student may continue an interrupted attempt. */
export function ResumePolicyCard({ values, errors, readOnly, onChange }: CardProps) {
  return (
    <Card
      as="section"
      aria-label="Resume policy"
      title="Resume policy"
      description="What happens when a student's connection drops or the browser closes during the exam. The policy is fixed for an attempt when it starts."
    >
      <div className={styles.column}>
        <Toggle
          label="Allow students to resume"
          description="Let a student continue the same attempt after a refresh, a crash or in a new tab."
          disabled={readOnly}
          checked={values.resumeEnabled}
          onChange={(event) => {
            onChange({ resumeEnabled: event.target.checked });
          }}
        />
        {values.resumeEnabled && (
          <>
            <TextInput
              label="Maximum number of resumes"
              required
              id={fieldId('maxResumes')}
              inputMode="numeric"
              autoComplete="off"
              disabled={readOnly}
              helperText={`From 0 to ${String(MAX_RESUMES_LIMIT)}. Refreshing the page does not reset the count.`}
              value={values.maxResumes}
              error={errors.maxResumes}
              onChange={(event) => {
                onChange({ maxResumes: event.target.value });
              }}
            />
            <Toggle
              label="Allow resume from a new tab or window"
              description="The older window stops saving answers."
              disabled={readOnly}
              checked={values.allowNewTabResume}
              onChange={(event) => {
                onChange({ allowNewTabResume: event.target.checked });
              }}
            />
            <Toggle
              label="Allow resume after the browser was closed or crashed"
              disabled={readOnly}
              checked={values.allowBrowserRestart}
              onChange={(event) => {
                onChange({ allowBrowserRestart: event.target.checked });
              }}
            />
          </>
        )}
        <p className={styles.muted}>
          The exam timer keeps running while a student is offline. This cannot be changed.
        </p>
      </div>
    </Card>
  );
}

const PROCTORING_ACTION_LABEL: Readonly<Record<ProctoringAction, string>> = {
  WARN: 'Warn the student only',
  FLAG_FOR_REVIEW: 'Flag the attempt for review',
  FORCE_SUBMIT: 'Submit the exam automatically',
};

/** When proctoring violations are flagged, or end the attempt. */
export function ProctoringPolicyCard({ values, errors, readOnly, onChange }: CardProps) {
  return (
    <Card
      as="section"
      aria-label="Proctoring policy"
      title="Proctoring policy"
      description="What happens when a student leaves fullscreen, switches tabs or similar. The system counts the violations itself. The policy is fixed for an attempt when it starts."
    >
      <div className={styles.column}>
        <Toggle
          label="Act on proctoring violations"
          description="When off, violations are recorded but never flagged or acted on."
          disabled={readOnly}
          checked={values.proctorEnabled}
          onChange={(event) => {
            onChange({ proctorEnabled: event.target.checked });
          }}
        />
        {values.proctorEnabled && (
          <>
            <TextInput
              label="Flag for review after (violations)"
              required
              id={fieldId('flagAfter')}
              inputMode="numeric"
              autoComplete="off"
              disabled={readOnly}
              value={values.flagAfter}
              error={errors.flagAfter}
              onChange={(event) => {
                onChange({ flagAfter: event.target.value });
              }}
            />
            <TextInput
              label="Violation limit"
              required
              id={fieldId('maxViolations')}
              inputMode="numeric"
              autoComplete="off"
              disabled={readOnly}
              helperText={`From 1 to ${String(MAX_VIOLATIONS_LIMIT)}.`}
              value={values.maxViolations}
              error={errors.maxViolations}
              onChange={(event) => {
                onChange({ maxViolations: event.target.value });
              }}
            />
            <RadioGroup
              legend="When the limit is reached"
              name={fieldId('proctorAction')}
              disabled={readOnly}
              options={(['WARN', 'FLAG_FOR_REVIEW', 'FORCE_SUBMIT'] as const).map((action) => ({
                value: action,
                label: PROCTORING_ACTION_LABEL[action],
              }))}
              value={values.proctorAction}
              onChange={(action) => {
                onChange({ proctorAction: action as ProctoringAction });
              }}
            />
          </>
        )}
      </div>
    </Card>
  );
}

const TIE_BREAKER_LABEL: Readonly<Record<TieBreaker, string>> = {
  MORE_CORRECT: 'More correct answers',
  FEWER_INCORRECT: 'Fewer incorrect answers',
  HIGHER_SECTION_SCORE: 'Higher section scores (in section order)',
  EARLIER_SUBMISSION: 'Earlier submission',
};

const MULTIPLE_CHOICE_LABEL: Readonly<Record<MultipleChoiceScoring | '', string>> = {
  '': 'Not configured (multiple-choice questions score nothing)',
  ALL_OR_NOTHING: 'All or nothing',
  PARTIAL_MARKING: 'Partial marking',
};

/** Moves one entry of an ordered list; the result is a new array. */
function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/** How the evaluation workers score the exam, and how ties and the next level are decided. */
export function ScoringConfigCard({ values, errors, readOnly, onChange }: CardProps) {
  const chosen = values.tieBreakers;
  const available = TIE_BREAKERS.filter((item) => !chosen.includes(item));
  return (
    <Card
      as="section"
      aria-label="Scoring configuration"
      title="Scoring configuration"
      description="How submitted exams are scored, ranked and qualified. Marks per question and negative marking are set above."
    >
      <div className={styles.column}>
        <TextInput
          label="Decimals kept in the score"
          required
          id={fieldId('scorePrecision')}
          inputMode="numeric"
          autoComplete="off"
          disabled={readOnly}
          helperText={`From 0 to ${String(MAX_PRECISION)}. Marks are rounded only when stored.`}
          value={values.scorePrecision}
          error={errors.scorePrecision}
          onChange={(event) => {
            onChange({ scorePrecision: event.target.value });
          }}
        />
        <TextInput
          label="Decimals kept in the percentage"
          required
          id={fieldId('percentagePrecision')}
          inputMode="numeric"
          autoComplete="off"
          disabled={readOnly}
          helperText={`From 0 to ${String(MAX_PRECISION)}.`}
          value={values.percentagePrecision}
          error={errors.percentagePrecision}
          onChange={(event) => {
            onChange({ percentagePrecision: event.target.value });
          }}
        />
        <Toggle
          label="Allow negative scores"
          description="When off, a section or total score below zero is raised to zero."
          disabled={readOnly}
          checked={values.allowNegativeScores}
          onChange={(event) => {
            onChange({ allowNegativeScores: event.target.checked });
          }}
        />
        <TextInput
          label="Minimum percentage in every section"
          id={fieldId('sectionMinPercent')}
          inputMode="decimal"
          autoComplete="off"
          disabled={readOnly}
          helperText="Optional. A student must reach it in every section to pass."
          value={values.sectionMinPercent}
          error={errors.sectionMinPercent}
          onChange={(event) => {
            onChange({ sectionMinPercent: event.target.value });
          }}
        />
        <RadioGroup
          legend="Multiple-choice scoring"
          name={fieldId('multipleChoice')}
          disabled={readOnly}
          options={(['', 'ALL_OR_NOTHING', 'PARTIAL_MARKING'] as const).map((item) => ({
            value: item,
            label: MULTIPLE_CHOICE_LABEL[item],
          }))}
          value={values.multipleChoice}
          onChange={(next) => {
            onChange({ multipleChoice: next as MultipleChoiceScoring | '' });
          }}
        />
        <fieldset className={styles.tieBreakers}>
          <legend>Tie-breakers, in order</legend>
          {chosen.length === 0 ? (
            <p className={styles.muted}>None. Students with the same score share the same rank.</p>
          ) : (
            <ol className={styles.tieBreakerList}>
              {chosen.map((item, index) => (
                <li key={item} className={styles.inline}>
                  <span>
                    {String(index + 1)}. {TIE_BREAKER_LABEL[item]}
                  </span>
                  {!readOnly && (
                    <>
                      <IconButton
                        aria-label={`Move "${TIE_BREAKER_LABEL[item]}" up`}
                        icon={<ArrowUp aria-hidden="true" />}
                        size="sm"
                        disabled={index === 0}
                        onClick={() => {
                          onChange({ tieBreakers: moved(chosen, index, index - 1) });
                        }}
                      />
                      <IconButton
                        aria-label={`Move "${TIE_BREAKER_LABEL[item]}" down`}
                        icon={<ArrowDown aria-hidden="true" />}
                        size="sm"
                        disabled={index === chosen.length - 1}
                        onClick={() => {
                          onChange({ tieBreakers: moved(chosen, index, index + 1) });
                        }}
                      />
                      <IconButton
                        aria-label={`Remove "${TIE_BREAKER_LABEL[item]}"`}
                        icon={<X aria-hidden="true" />}
                        size="sm"
                        onClick={() => {
                          onChange({ tieBreakers: chosen.filter((entry) => entry !== item) });
                        }}
                      />
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {!readOnly && available.length > 0 && (
            <div className={styles.inline}>
              {available.map((item) => (
                <Button
                  key={item}
                  variant="secondary"
                  size="sm"
                  leadingIcon={<Plus aria-hidden="true" />}
                  onClick={() => {
                    onChange({ tieBreakers: [...chosen, item] });
                  }}
                >
                  {TIE_BREAKER_LABEL[item]}
                </Button>
              ))}
            </div>
          )}
        </fieldset>
        <TextInput
          label="Next level for qualified students"
          id={fieldId('nextLevel')}
          autoComplete="off"
          maxLength={NEXT_LEVEL_MAX_LENGTH}
          disabled={readOnly}
          helperText="Optional, for example Level 2. When empty, the next level in the level order is used."
          value={values.nextLevel}
          error={errors.nextLevel}
          onChange={(event) => {
            onChange({ nextLevel: event.target.value });
          }}
        />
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
