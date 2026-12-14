import { useState } from 'react';
import { Plus, Sparkles, X } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { IconButton } from '@/components/buttons/IconButton';
import { Card } from '@/components/common/Card';
import { Checkbox } from '@/components/inputs/Checkbox';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import {
  MAX_RULE_COUNT,
  MAX_RULE_MESSAGE,
  MAX_RULE_THRESHOLDS,
  RULE_EVENT_TYPES,
  type RuleEventType,
  VIOLATION_RULE_ACTIONS,
  VIOLATION_RULE_METRICS,
  type ViolationRuleAction,
  type ViolationRuleMetric,
} from '@/types/exam-templates';

import {
  presetRules,
  type ProctorMode,
  RULE_ACTION_LABEL,
  RULE_EVENT_LABEL,
  RULE_METRIC_LABEL,
  ruleEvent,
  ruleThreshold,
  type RuleThresholdValues,
  thresholdSummary,
  unusedEventTypes,
} from '../rules-model';
import { fieldId } from '../template-model';
import { type CardProps } from './ConfigurationCards';

import styles from '../ExamTemplates.module.css';

export interface ViolationRulesCardProps extends CardProps {
  /** Only Portal Admins may change the rules; others see them read-only. */
  rulesEditable: boolean;
}

const MODE_LABEL: Readonly<Record<ProctorMode, string>> = {
  SIMPLE: 'Simple policy: a violation limit and a review flag',
  CUSTOM: 'Custom rules: weights, thresholds and actions',
};

/**
 * Chooses between the simple proctoring policy and configurable violation rules
 * (docs/proctoring-rules-api.md), and edits the rules. The simple policy's own fields stay in
 * the Proctoring policy card.
 */
export function ViolationRulesCard({
  values,
  errors,
  readOnly,
  onChange,
  rulesEditable,
}: ViolationRulesCardProps) {
  const locked = readOnly || !rulesEditable;
  const [eventToAdd, setEventToAdd] = useState<RuleEventType | null>(null);
  const available = unusedEventTypes(values.ruleEvents);
  const custom = values.proctorMode === 'CUSTOM';

  const updateThreshold = (index: number, patch: Partial<RuleThresholdValues>) => {
    onChange({
      ruleThresholds: values.ruleThresholds.map((threshold, at) =>
        at === index ? { ...threshold, ...patch } : threshold,
      ),
    });
  };

  return (
    <Card
      as="section"
      aria-label="Violation rules"
      title="Violation rules"
      description="How proctoring events are judged. Each attempt keeps the rules it started with."
    >
      <div className={styles.column}>
        {!rulesEditable && !readOnly && (
          <p className={styles.muted}>Only a Portal Admin can change the violation rules.</p>
        )}
        <RadioGroup
          legend="Evaluate violations with"
          name={fieldId('proctorMode')}
          disabled={locked}
          options={(['SIMPLE', 'CUSTOM'] as const).map((mode) => ({
            value: mode,
            label: MODE_LABEL[mode],
          }))}
          value={values.proctorMode}
          onChange={(mode) => {
            onChange({ proctorMode: mode as ProctorMode });
          }}
        />
        {custom && (
          <>
            <Toggle
              label="Act on the rules"
              description="When off, events still lower the integrity score but trigger no action."
              disabled={locked}
              checked={values.rulesEnabled}
              onChange={(event) => {
                onChange({ rulesEnabled: event.target.checked });
              }}
            />
            {!locked && (
              <div className={styles.inline}>
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={<Sparkles aria-hidden="true" />}
                  onClick={() => {
                    onChange(presetRules());
                  }}
                >
                  Use the recommended rules
                </Button>
                <span className={styles.muted}>
                  3 tab switches: final warning. 5 tab switches: submitted automatically.
                </span>
              </div>
            )}

            <fieldset className={styles.tieBreakers}>
              <legend>Weighted events</legend>
              <p className={styles.muted}>
                The integrity score starts at 100. Each event takes its weight off (never below 0).
              </p>
              {values.ruleEvents.length === 0 && (
                <p className={styles.muted}>No events are weighted yet.</p>
              )}
              <ul className={styles.ruleList}>
                {values.ruleEvents.map((event, index) => (
                  <li key={event.key} className={styles.ruleRow}>
                    <span className={styles.ruleName}>{RULE_EVENT_LABEL[event.eventType]}</span>
                    <TextInput
                      label={`Weight of ${RULE_EVENT_LABEL[event.eventType]}`}
                      id={fieldId(`ruleEvents.${String(index)}.weight`)}
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={locked}
                      value={event.weight}
                      error={errors[`ruleEvents.${String(index)}.weight`]}
                      onChange={(change) => {
                        onChange({
                          ruleEvents: values.ruleEvents.map((item, at) =>
                            at === index ? { ...item, weight: change.target.value } : item,
                          ),
                        });
                      }}
                    />
                    <Checkbox
                      label="Counts as a violation"
                      disabled={locked}
                      checked={event.countsAsViolation}
                      onChange={(change) => {
                        onChange({
                          ruleEvents: values.ruleEvents.map((item, at) =>
                            at === index
                              ? { ...item, countsAsViolation: change.target.checked }
                              : item,
                          ),
                        });
                      }}
                    />
                    {!locked && (
                      <IconButton
                        aria-label={`Remove ${RULE_EVENT_LABEL[event.eventType]}`}
                        icon={<X aria-hidden="true" />}
                        size="sm"
                        variant="tertiary"
                        onClick={() => {
                          onChange({
                            ruleEvents: values.ruleEvents.filter((_, at) => at !== index),
                          });
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {!locked && available.length > 0 && (
                <div className={styles.inline}>
                  <Select
                    label="Event to add"
                    options={available.map((type) => ({
                      value: type,
                      label: RULE_EVENT_LABEL[type],
                    }))}
                    value={eventToAdd}
                    onChange={(value) => {
                      setEventToAdd(value as RuleEventType | null);
                    }}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<Plus aria-hidden="true" />}
                    disabled={eventToAdd === null}
                    onClick={() => {
                      if (eventToAdd === null) return;
                      onChange({ ruleEvents: [...values.ruleEvents, ruleEvent(eventToAdd)] });
                      setEventToAdd(null);
                    }}
                  >
                    Add event
                  </Button>
                </div>
              )}
            </fieldset>

            <fieldset className={styles.tieBreakers}>
              <legend>Thresholds and actions</legend>
              <p className={styles.muted}>
                Each threshold acts once per attempt, when it is first reached. Later thresholds of
                the same kind must be at least as strict.
              </p>
              {errors.ruleThresholds && (
                <Alert status="error">
                  <span id={fieldId('ruleThresholds')} tabIndex={-1}>
                    {errors.ruleThresholds}
                  </span>
                </Alert>
              )}
              {values.ruleThresholds.length === 0 && (
                <p className={styles.muted}>No thresholds: events are only scored.</p>
              )}
              <ol className={styles.ruleList}>
                {values.ruleThresholds.map((threshold, index) => {
                  const at = `ruleThresholds.${String(index)}`;
                  const count = threshold.metric !== 'SCORE_AT_OR_BELOW';
                  return (
                    <li key={threshold.key} className={styles.ruleThreshold}>
                      <div className={styles.inline}>
                        <strong>Threshold {String(index + 1)}</strong>
                        <span className={styles.muted}>{thresholdSummary(threshold)}</span>
                        {!locked && (
                          <IconButton
                            aria-label={`Remove threshold ${String(index + 1)}`}
                            icon={<X aria-hidden="true" />}
                            size="sm"
                            variant="tertiary"
                            onClick={() => {
                              onChange({
                                ruleThresholds: values.ruleThresholds.filter((_, i) => i !== index),
                              });
                            }}
                          />
                        )}
                      </div>
                      <div className={styles.ruleFields}>
                        <Select
                          label="Measure"
                          options={VIOLATION_RULE_METRICS.map((metric) => ({
                            value: metric,
                            label: RULE_METRIC_LABEL[metric],
                          }))}
                          value={threshold.metric}
                          disabled={locked}
                          onChange={(value) => {
                            if (value === null) return;
                            updateThreshold(index, {
                              metric: value as ViolationRuleMetric,
                              eventType: value === 'EVENT_COUNT' ? threshold.eventType : '',
                            });
                          }}
                        />
                        {threshold.metric === 'EVENT_COUNT' && (
                          <Select
                            label="Event"
                            id={fieldId(`${at}.eventType`)}
                            options={RULE_EVENT_TYPES.map((type) => ({
                              value: type,
                              label: RULE_EVENT_LABEL[type],
                            }))}
                            value={threshold.eventType === '' ? null : threshold.eventType}
                            disabled={locked}
                            error={errors[`${at}.eventType`]}
                            onChange={(value) => {
                              updateThreshold(index, {
                                eventType: (value ?? '') as RuleEventType | '',
                              });
                            }}
                          />
                        )}
                        <TextInput
                          label={count ? 'Count' : 'Score'}
                          required
                          id={fieldId(`${at}.value`)}
                          inputMode={count ? 'numeric' : 'decimal'}
                          autoComplete="off"
                          disabled={locked}
                          helperText={
                            count ? `From 1 to ${String(MAX_RULE_COUNT)}.` : 'From 0 to 99.99.'
                          }
                          value={threshold.value}
                          error={errors[`${at}.value`]}
                          onChange={(change) => {
                            updateThreshold(index, { value: change.target.value });
                          }}
                        />
                        <Select
                          label="Action"
                          options={VIOLATION_RULE_ACTIONS.map((action) => ({
                            value: action,
                            label: RULE_ACTION_LABEL[action],
                          }))}
                          value={threshold.action}
                          disabled={locked}
                          onChange={(value) => {
                            if (value !== null) {
                              updateThreshold(index, { action: value as ViolationRuleAction });
                            }
                          }}
                        />
                      </div>
                      <TextInput
                        label="Message to the student"
                        id={fieldId(`${at}.message`)}
                        autoComplete="off"
                        disabled={locked}
                        helperText={`Optional, up to ${String(MAX_RULE_MESSAGE)} characters. Blank: the standard wording.`}
                        value={threshold.message}
                        error={errors[`${at}.message`]}
                        onChange={(change) => {
                          updateThreshold(index, { message: change.target.value });
                        }}
                      />
                    </li>
                  );
                })}
              </ol>
              {!locked && values.ruleThresholds.length < MAX_RULE_THRESHOLDS && (
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<Plus aria-hidden="true" />}
                    onClick={() => {
                      onChange({
                        ruleThresholds: [
                          ...values.ruleThresholds,
                          ruleThreshold(values.ruleThresholds),
                        ],
                      });
                    }}
                  >
                    Add threshold
                  </Button>
                </div>
              )}
            </fieldset>
          </>
        )}
      </div>
    </Card>
  );
}
