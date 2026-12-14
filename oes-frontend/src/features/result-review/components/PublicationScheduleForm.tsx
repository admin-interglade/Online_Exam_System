import { DatePicker } from '@/components/inputs/DatePicker';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { TimePicker } from '@/components/inputs/TimePicker';
import { todayIso } from '@/utils/date';

import { type ScheduleValues } from '../review-model';

import styles from '../ResultReview.module.css';

export type PublicationTiming = 'NOW' | 'SCHEDULED';

interface PublicationScheduleFormProps {
  readonly timing: PublicationTiming;
  readonly values: ScheduleValues;
  /** The zone the date and time are read in (the organization's). */
  readonly timeZone: string;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  readonly onTimingChange: (timing: PublicationTiming) => void;
  readonly onChange: (values: ScheduleValues) => void;
}

/** Publish immediately, or at a date and time in the organization's zone. */
export function PublicationScheduleForm({
  timing,
  values,
  timeZone,
  error,
  disabled,
  onTimingChange,
  onChange,
}: PublicationScheduleFormProps) {
  return (
    <div className={styles.column}>
      <RadioGroup
        legend="When"
        name="publication-timing"
        orientation="horizontal"
        disabled={disabled}
        value={timing}
        options={[
          { value: 'NOW', label: 'Publish now' },
          { value: 'SCHEDULED', label: 'Schedule' },
        ]}
        onChange={(value) => onTimingChange(value === 'SCHEDULED' ? 'SCHEDULED' : 'NOW')}
      />
      {timing === 'SCHEDULED' && (
        <div className={styles.scheduleFields}>
          <DatePicker
            label="Publication date"
            value={values.date}
            min={todayIso()}
            required
            disabled={disabled}
            error={error}
            onChange={(date) => onChange({ ...values, date })}
          />
          <TimePicker
            label="Publication time"
            value={values.time}
            required
            disabled={disabled}
            helperText={`Time zone: ${timeZone}`}
            onChange={(time) => onChange({ ...values, time })}
          />
        </div>
      )}
    </div>
  );
}
