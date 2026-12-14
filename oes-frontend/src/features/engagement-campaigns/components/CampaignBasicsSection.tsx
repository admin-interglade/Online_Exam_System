import { Card } from '@/components/common/Card';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import {
  CAMPAIGN_STATUSES,
  type CampaignStatus,
  STUDENT_STATUSES,
  type TargetStudentStatus,
} from '@/types/engagement';

import { STATUS_STYLE, STUDENT_STATUS_LABEL } from '../engagement-labels';
import { choices, type FormSectionProps } from './form-types';

import styles from '../EngagementCampaigns.module.css';

/** Name, description, status and who the campaign is for. */
export function CampaignBasicsSection({ form, options }: FormSectionProps) {
  const { limits } = options;
  const studentStatus = form.getFieldProps('studentStatus');
  const status = form.getFieldProps('status');
  const categories = form.getFieldProps('categoryIds');
  const schools = form.getFieldProps('schoolIds');
  const ended = form.values.status === 'ENDED';
  const statusChoices = choices(
    options.statuses.filter((item) => item.code !== 'ENDED'),
    CAMPAIGN_STATUSES.filter((item) => item !== 'ENDED'),
    (code) => STATUS_STYLE[code as CampaignStatus].label,
  );

  return (
    <>
      <Card as="section" aria-label="Details" title="Details">
        <div className={styles.fields}>
          <TextInput
            label="Name"
            required
            className={styles.full}
            maxLength={limits.nameMax}
            autoComplete="off"
            helperText="Each campaign needs its own name."
            {...form.getInputProps('name')}
          />
          <Textarea
            label="Description"
            rows={3}
            className={styles.full}
            maxLength={limits.descriptionMax}
            helperText="Only administrators see this."
            {...form.getInputProps('description')}
          />
          <Select
            label="Status"
            required
            options={ended ? [{ value: 'ENDED', label: 'Ended' }] : statusChoices}
            disabled={ended}
            helperText={
              ended
                ? 'This campaign has passed its end date.'
                : 'Draft and paused campaigns send nothing. An active one needs a valid setup.'
            }
            name={status.name}
            value={status.value}
            error={status.error}
            onBlur={status.onBlur}
            onChange={(value) => {
              status.onChange((value ?? 'DRAFT') as CampaignStatus);
            }}
          />
        </div>
      </Card>
      <Card as="section" aria-label="Audience" title="Audience">
        <div className={styles.fields}>
          <Select
            label="Students"
            required
            options={choices(
              options.studentStatuses,
              STUDENT_STATUSES,
              (code) => STUDENT_STATUS_LABEL[code as TargetStudentStatus],
            )}
            placeholder="Choose which students"
            helperText="The server decides who is eligible each time it runs."
            name={studentStatus.name}
            value={studentStatus.value}
            error={studentStatus.error}
            onBlur={studentStatus.onBlur}
            onChange={(value) => {
              studentStatus.onChange(value as TargetStudentStatus | null);
            }}
          />
          {options.categories.length > 0 && (
            <MultiSelect
              label="Categories"
              options={options.categories.map((item) => ({ value: item.id, label: item.name }))}
              placeholder="All categories"
              searchable
              clearable
              helperText="Leave empty for every category."
              value={categories.value}
              error={categories.error}
              onBlur={categories.onBlur}
              onChange={categories.onChange}
            />
          )}
          {options.schools.length > 0 && (
            <MultiSelect
              label="Schools"
              options={options.schools.map((item) => ({ value: item.id, label: item.name }))}
              placeholder="All schools"
              searchable
              clearable
              helperText="Leave empty for every school."
              value={schools.value}
              error={schools.error}
              onBlur={schools.onBlur}
              onChange={schools.onChange}
            />
          )}
        </div>
      </Card>
    </>
  );
}
