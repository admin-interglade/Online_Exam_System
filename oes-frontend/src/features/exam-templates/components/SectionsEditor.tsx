import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { IconButton } from '@/components/buttons/IconButton';
import { Card } from '@/components/common/Card';
import { Fieldset } from '@/components/forms/Fieldset';
import { TextInput } from '@/components/inputs/TextInput';
import { type TemplateLimits } from '@/types/exam-templates';

import {
  emptySection,
  type FieldErrors,
  fieldId,
  sectionTotals,
  type SectionValues,
} from '../template-model';

import styles from '../ExamTemplates.module.css';

export interface SectionsEditorProps {
  sections: readonly SectionValues[];
  errors: FieldErrors;
  /** A published or historic version: every control is disabled and no action is offered. */
  readOnly: boolean;
  limits: TemplateLimits;
  /** Topics the question bank has, as a hint. The backend validates the topics entered. */
  knownTopics: readonly string[];
  onChange: (sections: readonly SectionValues[]) => void;
}

const TOPIC_HINT_COUNT = 12;

/**
 * The sections of a template, in exam order: add, edit, reorder and remove. A change touches
 * only the section and field the administrator edits; nothing else is recalculated or rewritten.
 */
export function SectionsEditor({
  sections,
  errors,
  readOnly,
  limits,
  knownTopics,
  onChange,
}: SectionsEditorProps) {
  const totals = sectionTotals(sections);
  const update = (index: number, patch: Partial<SectionValues>) => {
    onChange(sections.map((section, at) => (at === index ? { ...section, ...patch } : section)));
  };
  const move = (index: number, offset: -1 | 1) => {
    const next = [...sections];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(index + offset, 0, moved);
    onChange(next);
  };
  const topicHint =
    knownTopics.length === 0
      ? 'Comma-separated. Leave blank to use any topic.'
      : `Comma-separated. Leave blank to use any topic. In the question bank: ${knownTopics
          .slice(0, TOPIC_HINT_COUNT)
          .join(', ')}${knownTopics.length > TOPIC_HINT_COUNT ? ', …' : ''}.`;

  return (
    <Card
      as="section"
      aria-label="Sections"
      title="Sections"
      description="Students see the sections in this order. Each section draws its questions from the approved question bank."
    >
      <div className={styles.column}>
        {errors.sections && (
          <p role="alert" id={fieldId('sections')} tabIndex={-1} className={styles.muted}>
            {errors.sections}
          </p>
        )}
        <ol className={styles.sections}>
          {sections.map((section, index) => {
            const at = `sections.${String(index)}`;
            const label = `Section ${String(index + 1)}`;
            const error = (field: string) => errors[`${at}.${field}`];
            const text = (field: keyof SectionValues) => ({
              id: fieldId(`${at}.${field}`),
              value: section[field],
              disabled: readOnly,
              error: error(field),
              autoComplete: 'off',
              onChange: (event: { target: { value: string } }) => {
                update(index, { [field]: event.target.value });
              },
            });
            return (
              <li key={section.key}>
                <fieldset className={styles.section} aria-label={label}>
                  <div className={styles.sectionHeader}>
                    <h3 className={styles.sectionTitle}>
                      {label}
                      {section.name.trim() !== '' && `: ${section.name.trim()}`}
                    </h3>
                    {!readOnly && (
                      <div className={styles.inline}>
                        <IconButton
                          aria-label={`Move ${label} up`}
                          icon={<ArrowUp aria-hidden="true" />}
                          variant="tertiary"
                          disabled={index === 0}
                          onClick={() => {
                            move(index, -1);
                          }}
                        />
                        <IconButton
                          aria-label={`Move ${label} down`}
                          icon={<ArrowDown aria-hidden="true" />}
                          variant="tertiary"
                          disabled={index === sections.length - 1}
                          onClick={() => {
                            move(index, 1);
                          }}
                        />
                        <IconButton
                          aria-label={`Remove ${label}`}
                          icon={<Trash2 aria-hidden="true" />}
                          variant="danger"
                          disabled={sections.length === 1}
                          onClick={() => {
                            onChange(sections.filter((_, position) => position !== index));
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <div className={styles.sectionFields}>
                    <TextInput
                      label="Section name"
                      required
                      maxLength={limits.sectionName}
                      className={styles.wide}
                      {...text('name')}
                    />
                    <TextInput
                      label="Question count"
                      required
                      inputMode="numeric"
                      {...text('questionCount')}
                    />
                    <TextInput
                      label="Marks per question"
                      required
                      inputMode="decimal"
                      {...text('marksPerQuestion')}
                    />
                    <TextInput
                      label="Topics"
                      helperText={topicHint}
                      className={styles.wide}
                      {...text('topics')}
                    />
                    <Fieldset
                      legend="Difficulty mix"
                      variant="group"
                      helperText="How many easy, medium and hard questions. Leave all three blank to use any difficulty."
                      error={error('difficultyMix')}
                      className={styles.wide}
                    >
                      <div className={styles.mix}>
                        <TextInput
                          label="Easy"
                          inputMode="numeric"
                          {...text('easy')}
                          id={fieldId(`${at}.difficultyMix`)}
                          error={undefined}
                        />
                        <TextInput label="Medium" inputMode="numeric" {...text('medium')} />
                        <TextInput label="Hard" inputMode="numeric" {...text('hard')} />
                      </div>
                    </Fieldset>
                    <TextInput
                      label="Section duration (minutes)"
                      helperText="Optional. Does not have to add up to the exam duration."
                      inputMode="numeric"
                      {...text('durationMinutes')}
                    />
                    <TextInput
                      label="Minimum score"
                      helperText="Optional section cut-off, in marks."
                      inputMode="decimal"
                      {...text('minimumScore')}
                    />
                  </div>
                </fieldset>
              </li>
            );
          })}
        </ol>
        <div className={styles.totals}>
          <p className={styles.total} role="status">
            Total: {String(totals.totalQuestions)}{' '}
            {totals.totalQuestions === 1 ? 'question' : 'questions'} in {String(sections.length)}{' '}
            {sections.length === 1 ? 'section' : 'sections'} · {String(totals.totalMarks)} marks
          </p>
          {!readOnly && (
            <Button
              variant="secondary"
              leadingIcon={<Plus aria-hidden="true" />}
              disabled={sections.length >= limits.maxSections}
              onClick={() => {
                onChange([...sections, emptySection()]);
              }}
            >
              Add section
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
