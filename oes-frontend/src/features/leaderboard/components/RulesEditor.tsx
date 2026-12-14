import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { IconButton } from '@/components/buttons/IconButton';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import {
  RULE_DIRECTIONS,
  RULE_FIELDS,
  type RuleDirection,
  type RuleField,
} from '@/types/leaderboard';

import {
  DEFAULT_DIRECTION,
  DIRECTION_LABELS,
  MAX_RULES,
  RULE_FIELD_LABELS,
  type RuleDraft,
  type RuleDraftErrors,
} from '../leaderboard-model';

import styles from '../Leaderboard.module.css';

const FIELD_OPTIONS = RULE_FIELDS.map((field) => ({
  value: field,
  label: RULE_FIELD_LABELS[field],
}));
const DIRECTION_OPTIONS = RULE_DIRECTIONS.map((direction) => ({
  value: direction,
  label: DIRECTION_LABELS[direction],
}));

export interface RulesEditorProps {
  drafts: readonly RuleDraft[];
  errors: readonly RuleDraftErrors[];
  /** Show row errors only once the admin tried to save. */
  showErrors: boolean;
  disabled: boolean;
  onChange: (drafts: RuleDraft[]) => void;
}

let nextKey = 0;

/** Rows of tie-breaking rules, displayed in priority order as entered. */
export function RulesEditor({ drafts, errors, showErrors, disabled, onChange }: RulesEditorProps) {
  const update = (index: number, patch: Partial<RuleDraft>) =>
    onChange(drafts.map((draft, at) => (at === index ? { ...draft, ...patch } : draft)));

  const add = () => {
    const used = new Set(drafts.map((draft) => draft.field));
    const field = RULE_FIELDS.find((candidate) => !used.has(candidate)) ?? 'SECTION_SCORE';
    const priorities = drafts.map((draft) => Number(draft.priority)).filter(Number.isFinite);
    nextKey += 1;
    onChange([
      ...drafts,
      {
        key: `new-${String(nextKey)}`,
        field,
        direction: DEFAULT_DIRECTION[field],
        priority: String(Math.max(0, ...priorities) + 1),
        sectionPosition: '',
      },
    ]);
  };

  return (
    <div className={styles.rules}>
      <ol className={styles.ruleList}>
        {drafts.map((draft, index) => {
          const rowErrors = showErrors ? (errors[index] ?? {}) : {};
          const label = `Rule ${String(index + 1)}`;
          return (
            <li key={draft.key} className={styles.ruleRow} aria-label={label}>
              <TextInput
                label="Priority"
                inputMode="numeric"
                className={styles.priority}
                value={draft.priority}
                error={rowErrors.priority}
                disabled={disabled}
                required
                onChange={(event) => update(index, { priority: event.target.value })}
              />
              <Select
                label="Ranking field"
                options={FIELD_OPTIONS}
                value={draft.field}
                error={rowErrors.field}
                disabled={disabled}
                required
                onChange={(value) => {
                  if (value === null) return;
                  const field = value as RuleField;
                  update(index, { field, direction: DEFAULT_DIRECTION[field] });
                }}
              />
              <Select
                label="Direction"
                options={DIRECTION_OPTIONS}
                value={draft.direction}
                disabled={disabled}
                required
                onChange={(value) => value && update(index, { direction: value as RuleDirection })}
              />
              {draft.field === 'SECTION_SCORE' && (
                <TextInput
                  label="Section number"
                  inputMode="numeric"
                  className={styles.priority}
                  value={draft.sectionPosition}
                  error={rowErrors.sectionPosition}
                  disabled={disabled}
                  required
                  onChange={(event) => update(index, { sectionPosition: event.target.value })}
                />
              )}
              <IconButton
                icon={<Trash2 aria-hidden="true" />}
                aria-label={`Remove ${label}`}
                variant="tertiary"
                disabled={disabled || drafts.length === 1}
                onClick={() => onChange(drafts.filter((_, at) => at !== index))}
              />
            </li>
          );
        })}
      </ol>
      <Button
        variant="secondary"
        size="sm"
        leadingIcon={<Plus aria-hidden="true" />}
        disabled={disabled || drafts.length >= MAX_RULES}
        onClick={add}
      >
        Add rule
      </Button>
    </div>
  );
}
