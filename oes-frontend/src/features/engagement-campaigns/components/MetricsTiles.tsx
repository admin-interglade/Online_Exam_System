import {
  CheckCheck,
  Eye,
  MailOpen,
  MousePointerClick,
  Send,
  TriangleAlert,
  UserCheck,
  Users,
} from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { type EngagementTotals } from '@/types/engagement';

import { formatCount, formatRate } from '../engagement-labels';

import styles from '../EngagementCampaigns.module.css';

/** Headline numbers. Counts and percentages as the server computed them. */
export function MetricsTiles({ totals }: { totals: EngagementTotals }) {
  return (
    <section aria-label="Key figures">
      <div className={styles.tiles}>
        <StatCard label="Students reached" value={formatCount(totals.audience)} icon={<Users />} />
        <StatCard
          label="Messages sent"
          value={formatCount(totals.sent)}
          hint={`${formatCount(totals.queued)} queued`}
          icon={<Send />}
        />
        <StatCard
          label="Delivered"
          value={formatCount(totals.delivered)}
          hint={`${formatRate(totals.deliveryRate)} of sent`}
          icon={<CheckCheck />}
          tone="success"
        />
        <StatCard
          label="Opened"
          value={formatCount(totals.opened)}
          hint={`${formatRate(totals.openRate)} of delivered (email)`}
          icon={<MailOpen />}
        />
        <StatCard
          label="Clicked"
          value={formatCount(totals.clicked)}
          hint={`${formatRate(totals.clickRate)} of delivered`}
          icon={<MousePointerClick />}
        />
        <StatCard
          label="Failed"
          value={formatCount(totals.failed)}
          icon={<TriangleAlert />}
          tone={totals.failed > 0 ? 'warning' : 'neutral'}
        />
        <StatCard
          label="Material views"
          value={formatCount(totals.materialViews)}
          hint={`${formatCount(totals.practiceStarts)} practice starts`}
          icon={<Eye />}
        />
        <StatCard
          label="Re-registered"
          value={formatCount(totals.reRegistrationCompleted)}
          hint={`${formatRate(totals.reRegistrationConversionRate)} of the audience · ${formatCount(totals.reRegistrationStarted)} started`}
          icon={<UserCheck />}
          tone="success"
        />
      </div>
    </section>
  );
}
