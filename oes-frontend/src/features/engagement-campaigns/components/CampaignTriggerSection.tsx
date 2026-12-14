import { Card } from '@/components/common/Card';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { ANCHORS, type ReminderAnchor, TRIGGER_TYPES, type TriggerType } from '@/types/engagement';

import { CONFIG_KIND, triggerDefaults } from '../campaign-form-model';
import { TRIGGER_HELP, TRIGGER_LABEL } from '../engagement-labels';
import { choices, type FormSectionProps } from './form-types';

import styles from '../EngagementCampaigns.module.css';

const ANCHOR_LABEL: Readonly<Record<ReminderAnchor, string>> = {
  EXAM_DATE: 'The exam date',
  REGISTRATION_DEADLINE: 'The registration deadline',
};

/** The trigger type and the settings that belong to it; the options endpoint drives the choices. */
export function CampaignTriggerSection({ form, options }: FormSectionProps) {
  const { limits } = options;
  const trigger = form.getFieldProps('triggerType');
  const anchor = form.getFieldProps('anchor');
  const kind = trigger.value ? CONFIG_KIND[trigger.value] : 'none';
  const served = options.triggerTypes.find((item) => item.code === trigger.value);

  const changeTrigger = (next: TriggerType | null) => {
    trigger.onChange(next);
    if (next) {
      // A new trigger starts from its own defaults so no setting of the old one is sent.
      const defaults = triggerDefaults(next, options);
      form.setFieldValue('daysList', defaults.daysList);
      form.setFieldValue('anchor', defaults.anchor);
      form.setFieldValue('lookbackHours', defaults.lookbackHours);
      form.setFieldValue('templateEvent', defaults.templateEvent);
    }
  };

  return (
    <Card as="section" aria-label="Trigger" title="Trigger">
      <div className={styles.fields}>
        <Select
          label="Trigger"
          required
          className={styles.full}
          options={choices(
            options.triggerTypes,
            TRIGGER_TYPES,
            (code) => TRIGGER_LABEL[code as TriggerType],
          )}
          placeholder="Choose what starts the message"
          helperText={
            trigger.value
              ? (served?.description ?? TRIGGER_HELP[trigger.value])
              : 'Each trigger has its own settings.'
          }
          name={trigger.name}
          value={trigger.value}
          error={trigger.error}
          onBlur={trigger.onBlur}
          onChange={(value) => {
            changeTrigger(value as TriggerType | null);
          }}
        />
        {(kind === 'inactiveDays' || kind === 'daysBefore') && (
          <TextInput
            label={kind === 'inactiveDays' ? 'Days without activity' : 'Days before'}
            required
            inputMode="numeric"
            autoComplete="off"
            helperText={
              kind === 'inactiveDays'
                ? `Whole days, separated by commas, for example 7, 14. A message goes out at each step; the later one is stronger. Up to ${String(limits.inactiveDays.maxItems)} steps, each from ${String(limits.inactiveDays.min)} to ${String(limits.inactiveDays.max ?? limits.inactiveDays.min)}.`
                : `Whole days, separated by commas, for example 30, 14, 7, 1. Up to ${String(limits.daysBefore.maxItems)} values, each from ${String(limits.daysBefore.min)} to ${String(limits.daysBefore.max ?? limits.daysBefore.min)}.`
            }
            {...form.getInputProps('daysList')}
          />
        )}
        {kind === 'daysBefore' && (
          <Select
            label="Count the days to"
            required
            options={ANCHORS.map((value) => ({ value, label: ANCHOR_LABEL[value] }))}
            name={anchor.name}
            value={anchor.value}
            error={anchor.error}
            onBlur={anchor.onBlur}
            onChange={(value) => {
              anchor.onChange(value as ReminderAnchor | null);
            }}
          />
        )}
        {kind === 'lookbackHours' && (
          <TextInput
            label="Look-back in hours"
            required
            inputMode="numeric"
            autoComplete="off"
            helperText="A material published within this many hours still counts. The default is 24."
            {...form.getInputProps('lookbackHours')}
          />
        )}
        {kind === 'none' && trigger.value && (
          <p className={`${styles.muted} ${styles.full}`}>This trigger has no settings.</p>
        )}
      </div>
    </Card>
  );
}
