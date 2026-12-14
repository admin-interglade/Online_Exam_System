import { Link } from 'react-router';
import { BellRing } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { useAccess } from '@/hooks/use-access';
import { useReattemptReminders } from '@/hooks/use-engagement';
import { type EngagementChannel, type ReminderStatus } from '@/types/engagement';
import { type Tone } from '@/types/ui';
import { formatDisplayDay } from '@/utils/display-day';

import styles from '../Reattempt.module.css';

const CHANNELS: Readonly<Record<EngagementChannel, string>> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  IN_APP: 'In the app',
};
const STATUS: Readonly<Record<ReminderStatus, { label: string; tone: Tone }>> = {
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  SENT: { label: 'Sent', tone: 'success' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
};

/**
 * "Upcoming reminders": the reminders the server has scheduled for the next eligible cycle,
 * shown exactly as returned (dates, order, status). Nothing is computed here. Without
 * `engagement:use` or when the answer cannot be read, the panel is simply not shown, so the
 * re-attempt page never depends on it.
 */
export function UpcomingReminders({ enabled }: { enabled: boolean }) {
  const can = useAccess();
  const allowed = enabled && can({ allPermissions: ['engagement:use'] });
  const reminders = useReattemptReminders(allowed);

  if (!allowed || !reminders.isSuccess) return null;
  return (
    <Card
      as="section"
      aria-label="Upcoming reminders"
      title="Upcoming reminders"
      description="We will remind you before your next attempt."
    >
      {reminders.data.length === 0 ? (
        <p className={styles.reminderMeta}>No reminders are scheduled right now.</p>
      ) : (
        <ul className={styles.reminders}>
          {reminders.data.map((item) => (
            <li
              key={`${item.campaignId}:${item.dueOn}:${String(item.daysBefore)}`}
              className={styles.reminder}
            >
              <span className={styles.reminderText}>
                <span>
                  <BellRing aria-hidden="true" /> {formatDisplayDay(item.dueOn)}
                </span>
                <span className={styles.reminderMeta}>
                  {item.campaignName} · {String(item.daysBefore)}{' '}
                  {item.daysBefore === 1 ? 'day' : 'days'} before ·{' '}
                  {item.channels.map((channel) => CHANNELS[channel]).join(', ')}
                </span>
              </span>
              <Badge tone={STATUS[item.status].tone} size="sm" dot>
                {STATUS[item.status].label}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.reminderMeta}>
        <Link to={ROUTES.STUDENT_COMMUNICATION_PREFERENCES}>Choose how we remind you</Link>
      </p>
    </Card>
  );
}
