import { type ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Pencil, Power } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useCampaign, useCampaignOptions } from '@/hooks/use-engagement';
import { normalizeApiError } from '@/services/api/api-error';
import { type Campaign } from '@/types/engagement';
import { formatDisplayDay } from '@/utils/display-day';

import { CampaignStatusBadge } from '../components/CampaignStatusBadge';
import { RecentRuns } from '../components/RecentRuns';
import { StatusToggleDialog, type StatusToggleTarget } from '../components/StatusToggleDialog';
import {
  channelList,
  formatCount,
  FREQUENCY_LABEL,
  STUDENT_STATUS_LABEL,
  TRIGGER_LABEL,
} from '../engagement-labels';
import { CAMPAIGN_PATHS, listPathFrom } from '../paths';

import styles from '../EngagementCampaigns.module.css';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Rules of the trigger in words, for example "After 7 and 14 days without activity". */
function triggerSummary(campaign: Campaign): string {
  const config = campaign.triggerConfig;
  const join = (days: readonly number[]) => days.join(', ');
  if (config.inactiveDays?.length)
    return `After ${join(config.inactiveDays)} days without activity`;
  if (config.daysBefore?.length) {
    const anchor = config.anchor === 'EXAM_DATE' ? 'the exam date' : 'the registration deadline';
    return `${join(config.daysBefore)} days before ${anchor}`;
  }
  if (config.lookbackHours !== undefined)
    return `Published in the last ${String(config.lookbackHours)} hours`;
  return 'No settings';
}

/** One campaign: its settings, results so far and the last runs. */
export function CampaignDetailPage() {
  const { campaignId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const can = useAccess();
  const canManage = can({ allPermissions: ['engagement-campaigns:manage'] });
  const detail = useCampaign(campaignId);
  const options = useCampaignOptions();
  const [toggle, setToggle] = useState<StatusToggleTarget | null>(null);
  const returnState: unknown = location.state;
  const backTo = listPathFrom(returnState);

  if (detail.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading the campaign">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (detail.isError) {
    const kind = normalizeApiError(detail.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Campaign" />
        <ErrorState
          title={kind === 'notFound' ? 'Campaign not found' : 'The campaign could not be loaded'}
          message={
            kind === 'forbidden' ? 'You do not have permission to view campaigns.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void detail.refetch()
          }
          retrying={detail.isFetching}
        />
        <Link to={backTo}>Back to campaigns</Link>
      </div>
    );
  }
  const { campaign, runs } = detail.data;
  const timeZone = options.data?.timeZone ?? null;
  const perf = campaign.performance;
  const canSwitch = canManage && campaign.status !== 'ENDED';
  const active = campaign.status === 'ACTIVE';

  return (
    <div className={styles.page}>
      <PageHeader
        title={campaign.name}
        description={campaign.description || undefined}
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            Back to campaigns
          </Link>
        }
        actions={
          <span className={styles.inline}>
            <CampaignStatusBadge status={campaign.status} />
            {canSwitch && (
              <Button
                variant="secondary"
                leadingIcon={<Power aria-hidden="true" />}
                onClick={() => {
                  setToggle({
                    id: campaign.id,
                    name: campaign.name,
                    status: active ? 'ACTIVE' : campaign.status === 'PAUSED' ? 'PAUSED' : 'DRAFT',
                  });
                }}
              >
                {active ? 'Pause' : 'Activate'}
              </Button>
            )}
            {canManage && (
              <Button
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() =>
                  void navigate(CAMPAIGN_PATHS.edit(campaign.id), { state: returnState })
                }
              >
                Edit
              </Button>
            )}
          </span>
        }
      />
      <Card as="section" aria-label="Settings" title="Settings">
        <dl className={styles.facts}>
          <Fact label="Students">{STUDENT_STATUS_LABEL[campaign.target.studentStatus]}</Fact>
          <Fact label="Trigger">
            {TRIGGER_LABEL[campaign.triggerType]}
            <span className={styles.muted}> · {triggerSummary(campaign)}</span>
          </Fact>
          <Fact label="Channels">{channelList(campaign.channels)}</Fact>
          <Fact label="Template event">{campaign.templateEvent}</Fact>
          <Fact label="Runs">
            {formatDisplayDay(campaign.startDate)}
            {campaign.endDate ? ` to ${formatDisplayDay(campaign.endDate)}` : ' onwards'}
          </Fact>
          <Fact label="Cadence">
            Up to {campaign.cadence.maxMessagesPerPeriod} per{' '}
            {(
              FREQUENCY_LABEL[campaign.cadence.frequency] ?? campaign.cadence.frequency
            ).toLowerCase()}
          </Fact>
          <Fact label="Cooldown">{campaign.cooldownHours} hours</Fact>
          <Fact label="Cap per student">
            {campaign.maxMessagesPerStudentPerPeriod} per period, all campaigns
          </Fact>
          {campaign.attributionDays !== null && (
            <Fact label="Attribution window">{campaign.attributionDays} days</Fact>
          )}
          <Fact label="Version">
            <Badge tone="neutral" size="sm">{`Version ${String(campaign.version)}`}</Badge>
          </Fact>
        </dl>
        {campaign.inApp && (
          <div className={styles.column}>
            <h2>In-app message</h2>
            <p className={styles.name}>{campaign.inApp.title}</p>
            <p className={styles.message}>{campaign.inApp.message}</p>
          </div>
        )}
      </Card>
      <Card as="section" aria-label="Results so far" title="Results so far">
        {perf ? (
          <dl className={styles.facts}>
            <Fact label="Sent">{formatCount(perf.sent)}</Fact>
            <Fact label="Delivered">{formatCount(perf.delivered)}</Fact>
            <Fact label="Opened">{formatCount(perf.opened)}</Fact>
            <Fact label="Re-registered">{formatCount(perf.reRegistrationCompleted)}</Fact>
          </dl>
        ) : (
          <EmptyState title="No results yet" description="Results appear after the first run." />
        )}
      </Card>
      <RecentRuns runs={runs} timeZone={timeZone} />
      <StatusToggleDialog
        target={toggle}
        onClose={() => {
          setToggle(null);
        }}
      />
    </div>
  );
}
