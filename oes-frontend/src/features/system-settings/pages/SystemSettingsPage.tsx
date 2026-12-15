import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useConfiguration } from '@/hooks/use-configuration-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type ConfigurationSetting } from '@/types/configuration';

import { ChangeHistory } from '../components/ChangeHistory';
import { SettingsSection } from '../components/SettingsSection';
import { type DraftValue } from '../setting-model';

import styles from '../SystemSettings.module.css';

const BANNER_MESSAGE = 'maintenance.banner-message';
const BANNER_ENABLED = 'maintenance.banner-enabled';

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  REGISTRATION: 'The date student ages are counted on for registration and categories.',
  PRACTICE: 'Limits for practice tests.',
  QUESTIONS: 'How imported questions reach the question bank.',
  AUTHENTICATION: 'Verification codes and account lockout after failed sign-ins.',
  REATTEMPT: 'Whether and when students may attempt an exam again.',
  PROCTORING: 'Webcam snapshots and violation thresholds during proctored exams.',
  NOTIFICATIONS:
    'Which emails and messages are sent. Fixed ones are needed for sign-in and onboarding.',
};

function BannerPreview({
  setting,
  drafts,
}: {
  setting: ConfigurationSetting | undefined;
  drafts: Readonly<Record<string, DraftValue>>;
}) {
  const draft = drafts[BANNER_MESSAGE];
  const text = typeof draft === 'string' ? draft.trim() : String(setting?.value ?? '');
  return (
    <div className={styles.meta}>
      <span className={styles.muted}>Preview</span>
      <div className={styles.preview}>{text === '' ? 'No message yet.' : text}</div>
    </div>
  );
}

/** System Settings: every managed setting by section, plus the change history. */
export function SystemSettingsPage() {
  const configuration = useConfiguration();

  let body;
  if (configuration.isPending) {
    body = (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-modal-sm)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  } else if (configuration.isError) {
    const kind = normalizeApiError(configuration.error).kind;
    // No values are shown at all: never defaults posing as saved configuration.
    body = (
      <ErrorState
        title={kind === 'forbidden' ? 'No access' : 'The settings could not be loaded'}
        message={
          kind === 'forbidden'
            ? 'You do not have permission to view system settings.'
            : 'No values are shown until they load. Try again.'
        }
        onRetry={kind === 'forbidden' ? undefined : () => void configuration.refetch()}
        retrying={configuration.isFetching}
      />
    );
  } else {
    const { categories, settings } = configuration.data;
    const byKey = new Map(settings.map((setting) => [setting.key, setting]));
    body = (
      <>
        {categories.map(({ category, label }) => {
          const group = settings.filter((setting) => setting.category === category);
          if (group.length === 0) return null;
          if (category !== 'MAINTENANCE') {
            return (
              <SettingsSection
                key={category}
                title={label}
                description={DESCRIPTIONS[category]}
                settings={group}
              />
            );
          }
          // Banner text and visibility are saved separately.
          const message = byKey.get(BANNER_MESSAGE);
          const enabled = byKey.get(BANNER_ENABLED);
          return (
            <div key={category} className={styles.page}>
              {message && (
                <SettingsSection
                  title="Maintenance banner message"
                  description="Plain text shown at the top of every page while the banner is on."
                  settings={[message]}
                  saveLabel="Save message"
                  extra={(drafts) => <BannerPreview setting={message} drafts={drafts} />}
                />
              )}
              {enabled && (
                <SettingsSection
                  title="Maintenance banner visibility"
                  description={
                    enabled.value === true
                      ? 'The banner is currently showing to everyone.'
                      : 'The banner is currently hidden.'
                  }
                  settings={[enabled]}
                  saveLabel="Apply visibility"
                />
              )}
            </div>
          );
        })}
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="System settings"
        description="Organization-wide rules. Changes apply as soon as they are saved; every change is recorded."
      />
      {body}
      <ChangeHistory settings={configuration.data?.settings ?? []} />
    </div>
  );
}
