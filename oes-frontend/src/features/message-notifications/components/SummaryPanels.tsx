import {
  CheckCheck,
  CircleAlert,
  ClipboardList,
  Clock,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  Percent,
} from 'lucide-react';

import { BarList, ColumnChart } from '@/components/charts';
import { Card } from '@/components/common/Card';
import { StatCard } from '@/components/common/StatCard';
import { type MessageSummary } from '@/types/messaging';

import { formatCount, formatDay, formatRate, STATUS_LABEL } from '../notification-labels';

import styles from '../MessageNotifications.module.css';

/** The headline numbers, exactly as the backend counted them for the chosen filters. */
export function SummaryCards({
  summary,
  reviewTo,
}: {
  summary: MessageSummary;
  /** Where "needing review" drills down to: the failed messages in the history. */
  reviewTo: string;
}) {
  const { totals } = summary;
  return (
    <section aria-label="Summary" className={styles.stats}>
      <StatCard
        label="Total notifications"
        value={formatCount(totals.total)}
        icon={<MessagesSquare />}
      />
      <StatCard
        label="SMS sent"
        value={formatCount(totals.smsSent)}
        icon={<MessageSquareText />}
        tone="primary"
      />
      <StatCard
        label="WhatsApp sent"
        value={formatCount(totals.whatsappSent)}
        icon={<MessageCircle />}
        tone="primary"
      />
      <StatCard
        label="Delivered"
        value={formatCount(totals.delivered)}
        hint="Delivered or read"
        icon={<CheckCheck />}
        tone="success"
      />
      <StatCard
        label="Failed"
        value={formatCount(totals.failed)}
        hint="Failed, expired or rejected"
        icon={<CircleAlert />}
        tone="error"
      />
      <StatCard
        label="Pending / queued"
        value={formatCount(totals.pending)}
        icon={<Clock />}
        tone="info"
      />
      <StatCard
        label="Success rate"
        value={formatRate(totals.successRate)}
        hint="Of the messages no longer queued"
        icon={<Percent />}
        tone="success"
      />
      <StatCard
        label="Failure rate"
        value={formatRate(totals.failureRate)}
        hint="Of the messages no longer queued"
        icon={<Percent />}
        tone="error"
      />
      <StatCard
        label="Needing retry or review"
        value={formatCount(totals.needsReview)}
        hint="Failed messages that can still be sent again"
        icon={<ClipboardList />}
        tone="warning"
        highlighted={totals.needsReview > 0}
        to={totals.needsReview > 0 ? reviewTo : null}
        linkLabel={`View ${formatCount(totals.needsReview)} failed notifications`}
      />
    </section>
  );
}

/**
 * One measure per chart, each with its own title; every bar and column carries its label and
 * exact value as text (and a hidden table), so no chart depends on colour or needs a legend key.
 */
export function SummaryCharts({ summary }: { summary: MessageSummary }) {
  const points = (pick: (day: MessageSummary['daily'][number]) => number) =>
    summary.daily.map((day) => ({ key: day.date, label: formatDay(day.date), value: pick(day) }));
  return (
    <div className={styles.charts}>
      <Card as="section" aria-label="Notifications per day" title="Notifications per day">
        <div className={styles.column}>
          <ColumnChart
            title="Created per day"
            valueLabel="Notifications"
            points={points((day) => day.total)}
            formatValue={formatCount}
          />
          <ColumnChart
            title="Failed per day"
            valueLabel="Failed notifications"
            points={points((day) => day.failed)}
            formatValue={formatCount}
          />
        </div>
      </Card>
      <div className={styles.column}>
        <Card as="section" aria-label="By status" title="By status">
          <BarList
            aria-label="Notifications by delivery status"
            items={summary.byStatus.map((row) => ({
              id: row.status,
              label: STATUS_LABEL[row.status],
              value: row.count,
            }))}
            formatValue={formatCount}
            describeValue={(value) => `${formatCount(value)} notifications`}
          />
        </Card>
        <Card
          as="section"
          aria-label="By channel"
          title="By channel"
          description="All notifications of the channel, with its delivery success rate."
        >
          <BarList
            aria-label="Notifications by channel"
            items={summary.byChannel.map((row) => ({
              id: row.channel,
              label: row.label,
              value: row.total,
              meta: `${formatCount(row.delivered)} delivered · ${formatCount(row.failed)} failed · ${formatRate(row.successRate)} success`,
            }))}
            formatValue={formatCount}
            describeValue={(value) => `${formatCount(value)} notifications`}
          />
        </Card>
      </div>
    </div>
  );
}
