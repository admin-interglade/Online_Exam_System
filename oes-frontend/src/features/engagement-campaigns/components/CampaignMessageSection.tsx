import { Link } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { Card } from '@/components/common/Card';
import { CheckboxGroup } from '@/components/inputs/CheckboxGroup';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { useAccess } from '@/hooks/use-access';
import { ENGAGEMENT_CHANNELS, type EngagementChannel } from '@/types/engagement';

import { templateEventsFor } from '../campaign-form-model';
import { CHANNEL_LABEL } from '../engagement-labels';
import { choices, type FormSectionProps } from './form-types';

import styles from '../EngagementCampaigns.module.css';

/** Channels, the template event (wording lives in the template screens) and the in-app text. */
export function CampaignMessageSection({ form, options }: FormSectionProps) {
  const can = useAccess();
  const { limits } = options;
  const channels = form.getFieldProps('channels');
  const templateEvent = form.getFieldProps('templateEvent');
  const events = templateEventsFor(form.values.triggerType, options);
  const usesEmail = channels.value.includes('EMAIL');
  const usesSms = channels.value.includes('SMS');
  const usesInApp = channels.value.includes('IN_APP');

  return (
    <Card as="section" aria-label="Message" title="Message">
      <div className={styles.fields}>
        <CheckboxGroup
          legend="Channels"
          required
          className={styles.full}
          orientation="horizontal"
          options={choices(
            options.channels,
            ENGAGEMENT_CHANNELS,
            (code) => CHANNEL_LABEL[code as EngagementChannel],
          )}
          helperText="Students who switched a channel off in their communication preferences do not receive it there."
          name={channels.name}
          value={channels.value}
          error={channels.error}
          onChange={(value) => {
            channels.onChange(value as EngagementChannel[]);
          }}
        />
        <Select
          label="Message template"
          required
          className={styles.full}
          options={events.map((item) => ({ value: item.code, label: item.label }))}
          placeholder={form.values.triggerType ? 'Choose a template' : 'Choose a trigger first'}
          disabled={!form.values.triggerType}
          helperText="The email and SMS wording comes from this template event. Edit it in the template screens."
          name={templateEvent.name}
          value={templateEvent.value}
          error={templateEvent.error}
          onBlur={templateEvent.onBlur}
          onChange={templateEvent.onChange}
        />
        <div className={`${styles.templateLinks} ${styles.full}`}>
          {usesEmail && can({ allPermissions: ['email-templates:read'] }) && (
            <Link to={ROUTES.EMAIL_TEMPLATES}>Edit the email wording in Email templates</Link>
          )}
          {usesSms && can({ allPermissions: ['message-templates:read'] }) && (
            <Link to={ROUTES.SMS_TEMPLATES}>Edit the SMS wording in SMS templates</Link>
          )}
        </div>
        {usesInApp && (
          <>
            <TextInput
              label="In-app title"
              required
              className={styles.full}
              maxLength={limits.inAppTitleMax}
              autoComplete="off"
              {...form.getInputProps('inAppTitle')}
            />
            <Textarea
              label="In-app message"
              required
              rows={4}
              className={styles.full}
              maxLength={limits.inAppMessageMax}
              helperText="Plain text: no HTML and no web addresses. Students are taken to the right page when they open it."
              {...form.getInputProps('inAppMessage')}
            />
          </>
        )}
      </div>
    </Card>
  );
}
