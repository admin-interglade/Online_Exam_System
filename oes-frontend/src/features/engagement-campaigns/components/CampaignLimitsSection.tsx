import { Card } from '@/components/common/Card';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { CADENCE_FREQUENCIES, type CadenceFrequency } from '@/types/engagement';

import { FREQUENCY_LABEL } from '../engagement-labels';
import { choices, type FormSectionProps } from './form-types';

import styles from '../EngagementCampaigns.module.css';

/** Cadence, cooldown, caps and the dates the campaign runs. Dates are in the organization zone. */
export function CampaignLimitsSection({ form, options }: FormSectionProps) {
  const { limits, timeZone } = options;
  const frequency = form.getFieldProps('frequency');
  const startDate = form.getFieldProps('startDate');
  const endDate = form.getFieldProps('endDate');
  const period = FREQUENCY_LABEL[frequency.value ?? 'WEEKLY']?.toLowerCase() ?? 'period';

  return (
    <>
      <Card as="section" aria-label="Limits" title="Limits">
        <div className={styles.fields}>
          <Select
            label="Period"
            required
            options={choices(
              options.frequencies,
              CADENCE_FREQUENCIES,
              (code) => FREQUENCY_LABEL[code] ?? code,
            )}
            helperText="The window the message limits below are counted in."
            name={frequency.name}
            value={frequency.value}
            error={frequency.error}
            onBlur={frequency.onBlur}
            onChange={(value) => {
              frequency.onChange(value as CadenceFrequency | null);
            }}
          />
          <TextInput
            label={`Messages per ${period} from this campaign`}
            required
            inputMode="numeric"
            helperText={`From ${String(limits.maxMessagesPerPeriod.min)} to ${String(limits.maxMessagesPerPeriod.max ?? '')}.`}
            {...form.getInputProps('maxMessagesPerPeriod')}
          />
          <TextInput
            label="Cooldown in hours"
            required
            inputMode="numeric"
            helperText={`The least time between two messages of this campaign to one student. At least ${String(limits.cooldownHoursMin)}.`}
            {...form.getInputProps('cooldownHours')}
          />
          <TextInput
            label={`Messages per student per ${period}, all campaigns`}
            required
            inputMode="numeric"
            helperText="A student never receives more than this across every campaign."
            {...form.getInputProps('maxMessagesPerStudentPerPeriod')}
          />
          <TextInput
            label="Attribution window in days"
            inputMode="numeric"
            helperText={`How long after a message a student's action counts for the campaign, ${String(limits.attributionDays.min)} to ${String(limits.attributionDays.max ?? '')}. Leave empty for the server's default.`}
            {...form.getInputProps('attributionDays')}
          />
        </div>
      </Card>
      <Card as="section" aria-label="Schedule" title="Schedule">
        <div className={styles.fields}>
          <DatePicker
            label="Start date"
            required
            helperText={
              timeZone
                ? `Calendar dates in ${timeZone}.`
                : 'Calendar dates in the organization time zone.'
            }
            name={startDate.name}
            value={startDate.value}
            error={startDate.error}
            onBlur={startDate.onBlur}
            onChange={startDate.onChange}
          />
          <DatePicker
            label="End date"
            required
            min={startDate.value ?? undefined}
            helperText="The last day the campaign can send."
            name={endDate.name}
            value={endDate.value}
            error={endDate.error}
            onBlur={endDate.onBlur}
            onChange={endDate.onChange}
          />
        </div>
      </Card>
    </>
  );
}
