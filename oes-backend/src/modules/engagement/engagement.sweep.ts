import type { BackgroundJob } from '../../common/jobs/polling-worker.js';

import { EngagementRepository, type SyncCandidate } from './engagement.repository.js';
import {
  addDays,
  dayInZone,
  mapEmailStatus,
  mapMessageStatus,
  type MappedStatus,
  mergeStatus,
  type NotificationStatus,
  startOfDayInZone,
  withinCampaignWindow,
} from './engagement.rules.js';
import { EngagementRunner, type RunnerDeps } from './engagement.runner.js';

/** How far back queued messages are still followed until they reach a final state. */
const SYNC_WINDOW_DAYS = 30;
const SYNC_BATCH = 500;
const STATUS_SYNC_INTERVAL_MS = 5 * 60_000;
const METRICS_INTERVAL_MS = 30 * 60_000;

export interface SweepSummary {
  readonly campaigns: number;
  readonly ended: number;
  readonly cancelled: number;
}

/**
 * The scheduled side of the engagement campaigns: the sweep of the active campaigns, the status
 * sync that copies the delivery queues' progress into `engagement_notifications`, and the metrics
 * refresh. Every step is safe to repeat and to run on several instances at once.
 */
export class EngagementSweepService {
  private readonly runner: EngagementRunner;

  constructor(private readonly deps: RunnerDeps & { readonly sweepIntervalMs: number }) {
    this.runner = new EngagementRunner(deps);
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /** The three background jobs, each gated by its own interval (like the other sweeps). */
  jobs(): BackgroundJob[] {
    let nextSweepAt = 0;
    let nextSyncAt = 0;
    let nextMetricsAt = 0;
    return [
      {
        name: 'engagement-campaign-sweep',
        runOnce: async () => {
          if (Date.now() < nextSweepAt) return false;
          nextSweepAt = Date.now() + this.deps.sweepIntervalMs;
          await this.sweep();
          return false;
        },
      },
      {
        name: 'engagement-status-sync',
        runOnce: async () => {
          if (Date.now() < nextSyncAt) return false;
          const examined = await this.syncStatuses();
          // A full batch means more is waiting: go again right away.
          if (examined < SYNC_BATCH) nextSyncAt = Date.now() + STATUS_SYNC_INTERVAL_MS;
          return examined >= SYNC_BATCH;
        },
      },
      {
        name: 'engagement-metrics-refresh',
        runOnce: async () => {
          if (Date.now() < nextMetricsAt) return false;
          nextMetricsAt = Date.now() + METRICS_INTERVAL_MS;
          await this.refreshMetrics();
          return false;
        },
      },
    ];
  }

  // --- the sweep -------------------------------------------------------------------------------------

  /** Ends campaigns past their end date and runs every active campaign that is in its window. */
  async sweep(): Promise<SweepSummary> {
    const repository = new EngagementRepository(this.deps.db);
    const now = this.now();
    const today = dayInZone(now, this.deps.timeZone);
    let campaigns = 0;
    let ended = 0;
    let cancelled = 0;

    for (const campaign of await repository.activeCampaigns()) {
      if (today > campaign.end_date) {
        await repository.setStatus(campaign.id, 'ENDED', null);
        await this.deps.audit.record({
          action: 'engagement.campaign.status-changed',
          outcome: 'success',
          actor: { type: 'system' },
          resource: { type: 'engagement-campaign', id: campaign.id },
          tenant: { organizationId: campaign.organization_id },
          metadata: { from: 'ACTIVE', to: 'ENDED', reason: 'end-date-passed' },
        });
        ended += 1;
        cancelled += await this.runner.cancelQueued({ ...campaign, status: 'ENDED' });
        continue;
      }
      if (!withinCampaignWindow(today, campaign.start_date, campaign.end_date)) continue;
      try {
        await this.runner.runCampaign(campaign, 'SCHEDULED');
        campaigns += 1;
      } catch (cause: unknown) {
        // One campaign never stops the others.
        this.deps.logger.error({ err: cause, campaignId: campaign.id }, 'engagement sweep failed');
      }
    }

    // Paused or ended campaigns send nothing more: whatever still waits in the queue is withdrawn.
    for (const campaign of await repository.inactiveCampaignsWithQueued()) {
      cancelled += await this.runner.cancelQueued(campaign);
    }
    return { campaigns, ended, cancelled };
  }

  // --- status sync -----------------------------------------------------------------------------------

  /**
   * Copies the underlying email / SMS / in-app status and timestamps into the engagement rows.
   * Status only moves forward; FAILED and CANCELLED are final. Returns how many rows were looked at.
   */
  async syncStatuses(limit = SYNC_BATCH): Promise<number> {
    const repository = new EngagementRepository(this.deps.db);
    const now = this.now();
    const since = new Date(now.getTime() - SYNC_WINDOW_DAYS * 86_400_000);
    const candidates = await repository.syncCandidates(since, limit);
    const untouched: string[] = [];
    for (const candidate of candidates) {
      const change = syncChange(candidate);
      if (!change) {
        untouched.push(candidate.id);
        continue;
      }
      await repository.applySync(candidate.id, { ...change, at: now });
    }
    await repository.touchSynced(untouched, now);
    return candidates.length;
  }

  // --- metrics ---------------------------------------------------------------------------------------

  /**
   * Recomputes the daily summary (idempotent upsert) for every organization with recent messages,
   * back far enough to include the attribution window of its campaigns (and at least the last
   * 3 days), and records the server-side events (re-registrations, practice completions).
   */
  async refreshMetrics(): Promise<void> {
    const repository = new EngagementRepository(this.deps.db);
    const now = this.now();
    const lookback = new Date(now.getTime() - 63 * 86_400_000);
    for (const organizationId of await repository.organizationsWithNotifications(lookback)) {
      const attribution = await repository.maxAttributionDays(organizationId);
      const today = dayInZone(now, this.deps.timeZone);
      await this.refreshRange(organizationId, addDays(today, -(attribution + 2)), today);
    }
  }

  /** Recomputes the days `fromDay`..`toDay` (organization time zone) of one organization. */
  async refreshRange(organizationId: string, fromDay: string, toDay: string): Promise<void> {
    const repository = new EngagementRepository(this.deps.db);
    const zone = this.deps.timeZone;
    const fromInstant = startOfDayInZone(fromDay, zone);
    const toInstant = startOfDayInZone(addDays(toDay, 1), zone);
    await repository.recordServerEvents(organizationId, fromInstant);
    await repository.refreshMetrics(organizationId, fromInstant, toInstant, zone);
    await repository.clearEmptyMetricsDays(
      organizationId,
      fromDay,
      toDay,
      fromInstant,
      toInstant,
      zone,
    );
  }
}

/** What a candidate's row should become, or null when nothing changed. */
export function syncChange(candidate: SyncCandidate): {
  status: NotificationStatus;
  sentAt: Date | null;
  deliveredAt: Date | null;
  openedAt: Date | null;
  failureReason: string | null;
  providerMessageId: string | null;
} | null {
  let mapped: MappedStatus | null = null;
  let sentAt: Date | null = null;
  let deliveredAt: Date | null = null;
  let openedAt: Date | null = null;
  let providerMessageId: string | null = null;

  if (candidate.provider_ref_type === 'EMAIL' && candidate.email_status) {
    mapped = mapEmailStatus(candidate.email_status);
    sentAt = candidate.email_sent_at;
    deliveredAt = candidate.email_delivered_at;
    providerMessageId = candidate.email_provider_message_id;
  } else if (candidate.provider_ref_type === 'MESSAGE' && candidate.message_status) {
    mapped = mapMessageStatus(candidate.message_status);
    sentAt = candidate.message_sent_at;
    deliveredAt = candidate.message_delivered_at;
    openedAt = candidate.message_read_at;
    providerMessageId = candidate.message_provider_message_id;
  } else if (candidate.provider_ref_type === 'IN_APP' && candidate.in_app_read_at) {
    // Reading the notification anywhere in the app counts as opening it.
    mapped = { status: 'OPENED', failureReason: null };
    openedAt = candidate.in_app_read_at;
  }
  if (!mapped) return null;

  const status = mergeStatus(candidate.status, mapped.status);
  const failureReason = status === 'FAILED' || status === 'CANCELLED' ? mapped.failureReason : null;
  const learnsTimes =
    (sentAt !== null && candidate.sent_at === null) ||
    (deliveredAt !== null && candidate.delivered_at === null) ||
    (openedAt !== null && candidate.opened_at === null);
  if (status === candidate.status && !learnsTimes) return null;
  return { status, sentAt, deliveredAt, openedAt, failureReason, providerMessageId };
}
