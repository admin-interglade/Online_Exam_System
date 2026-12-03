import { Card } from '@/components/common/Card';
import { type SessionPolicy } from '@/types/auth';
import { describeDuration } from '@/utils/idle-timer';

import styles from '../Account.module.css';

const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export interface SessionDetailsCardProps {
  policy: SessionPolicy | null;
}

/** What the backend enforces for this session, in plain words. No token or identifier. */
export function SessionDetailsCard({ policy }: SessionDetailsCardProps) {
  return (
    <Card as="section" title="This session">
      {policy ? (
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Signs out after inactivity</dt>
            <dd>{describeDuration(policy.idleTimeoutSeconds)}</dd>
          </div>
          {policy.idleTimeoutEnforced && policy.idleWarningSeconds > 0 && (
            <div className={styles.fact}>
              <dt>Warning before signing out</dt>
              <dd>{describeDuration(policy.idleWarningSeconds)}</dd>
            </div>
          )}
          <div className={styles.fact}>
            <dt>Session ends at the latest</dt>
            <dd>{DATE_TIME.format(new Date(policy.absoluteExpiresAt))}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Remember me</dt>
            <dd>{policy.rememberMe ? 'On' : 'Off'}</dd>
          </div>
        </dl>
      ) : (
        <p>Session details are not available.</p>
      )}
      <p className={styles.note}>
        Always sign out on a shared computer. Changing your password signs you out on every other
        device.
      </p>
    </Card>
  );
}
