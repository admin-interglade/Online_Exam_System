import { Card } from '@/components/common/Card';
import { StatCard } from '@/components/common/StatCard';
import { type BroadcastStatistics, type ChannelStatistics } from '@/types/broadcasts';
import { cn } from '@/utils/class-names';

import { formatCount, formatRate } from '../broadcast-labels';

import styles from '../Broadcasts.module.css';

interface Segment {
  label: string;
  value: number;
  tone: 'toneSuccess' | 'tonePrimary' | 'toneNeutral' | 'toneError';
}

/**
 * A stacked bar with its legend. The legend carries every number as text, so the chart never
 * depends on colour or on seeing the bar.
 */
function Breakdown({ title, segments }: { title: string; segments: Segment[] }) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  return (
    <Card as="section" aria-label={title} title={title}>
      <div className={styles.column}>
        <div className={styles.bar} aria-hidden="true">
          {total > 0 &&
            segments
              .filter((segment) => segment.value > 0)
              .map((segment) => (
                <span
                  key={segment.label}
                  className={cn(styles.segment, styles[segment.tone])}
                  style={{ flexGrow: segment.value }}
                />
              ))}
        </div>
        <ul className={styles.legend}>
          {segments.map((segment) => (
            <li key={segment.label} className={styles.legendItem}>
              <span className={cn(styles.swatch, styles[segment.tone])} aria-hidden="true" />
              <span>
                {segment.label}: <strong>{formatCount(segment.value)}</strong>
              </span>
            </li>
          ))}
        </ul>
        {total === 0 && <p className={styles.muted}>Nothing on this channel yet.</p>}
      </div>
    </Card>
  );
}

/** Sent-but-not-yet-delivered, delivered, waiting and not delivered add up to the total. */
function channelSegments(stats: ChannelStatistics): Segment[] {
  return [
    { label: 'Delivered', value: stats.delivered, tone: 'toneSuccess' },
    { label: 'Sent, not yet confirmed', value: stats.sent - stats.delivered, tone: 'tonePrimary' },
    { label: 'Queued', value: stats.queued, tone: 'toneNeutral' },
    { label: 'Failed or not sent', value: stats.failed, tone: 'toneError' },
  ];
}

/** Totals, rates and one breakdown per channel the broadcast uses. */
export function StatisticsPanel({ statistics }: { statistics: BroadcastStatistics }) {
  const { totals, email, sms, inApp } = statistics;
  return (
    <div className={styles.column}>
      <div className={styles.cards}>
        <StatCard label="Total deliveries" value={formatCount(totals.total)} />
        <StatCard label="Successful" value={formatCount(totals.successful)} tone="success" />
        <StatCard
          label="Failed"
          value={formatCount(totals.failed)}
          tone={totals.failed > 0 ? 'error' : 'neutral'}
          highlighted={totals.failed > 0}
        />
        <StatCard label="Pending" value={formatCount(totals.pending)} />
        <StatCard label="Delivery rate" value={formatRate(totals.deliveryRate)} />
        <StatCard label="Failure rate" value={formatRate(totals.failureRate)} />
      </div>
      <p className={styles.muted}>
        One delivery per student and channel. “Failed” includes deliveries that could not be sent at
        all, for example because the student opted out of the channel.
      </p>
      {email && <Breakdown title="Email" segments={channelSegments(email)} />}
      {sms && <Breakdown title="SMS" segments={channelSegments(sms)} />}
      {inApp && (
        <Breakdown
          title="In-app"
          segments={[
            { label: 'Read', value: inApp.read, tone: 'toneSuccess' },
            { label: 'Unread', value: inApp.unread, tone: 'toneNeutral' },
          ]}
        />
      )}
      {inApp && (
        <p className={styles.muted}>
          {formatCount(inApp.created)} in-app{' '}
          {inApp.created === 1 ? 'notification was' : 'notifications were'} created.
        </p>
      )}
    </div>
  );
}
