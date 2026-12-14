import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';

import { aggregateMetrics } from './engagement.metrics.js';
import { EngagementRepository } from './engagement.repository.js';
import { addDays, dayInZone, daysBetween, isCalendarDate, LIMITS } from './engagement.rules.js';
import type { MetricsDto, MetricsQuery } from './engagement.schemas.js';
import type { EngagementSweepService } from './engagement.sweep.js';

export interface EngagementMetricsDeps {
  readonly db: Kysely<Database>;
  readonly timeZone: string;
  readonly sweep: EngagementSweepService;
  readonly now?: () => Date;
}

/** The metrics endpoint: reads only the daily summary table, never raw events. */
export class EngagementMetricsService {
  constructor(private readonly deps: EngagementMetricsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  /** `from`/`to` in the organization time zone; defaults to the last 30 days. */
  private range(from: string | undefined, to: string | undefined): { from: string; to: string } {
    const today = dayInZone(this.now(), this.deps.timeZone);
    const end = to ?? today;
    const start = from ?? addDays(end, -29);
    const issues: { field: string; issue: string }[] = [];
    if (!isCalendarDate(start)) issues.push({ field: 'from', issue: 'Enter a valid date.' });
    if (!isCalendarDate(end)) issues.push({ field: 'to', issue: 'Enter a valid date.' });
    if (issues.length === 0) {
      if (start > end) issues.push({ field: 'from', issue: 'The start cannot be after the end.' });
      else if (daysBetween(start, end) + 1 > LIMITS.metricsMaxDays) {
        issues.push({
          field: 'to',
          issue: `The range can be at most ${String(LIMITS.metricsMaxDays)} days.`,
        });
      }
    }
    if (issues.length > 0) throw AppError.validation(issues);
    return { from: start, to: end };
  }

  async metrics(
    principal: Principal,
    query: MetricsQuery,
  ): Promise<{ data: MetricsDto; meta: { from: string; to: string; generatedAt: string } }> {
    const organizationId = this.organizationOf(principal);
    const range = this.range(query.from, query.to);
    const repository = new EngagementRepository(this.deps.db);
    if (query.campaignId) {
      const campaign = await repository.findCampaign(organizationId, query.campaignId);
      if (!campaign) throw new AppError('CAMPAIGN_NOT_FOUND');
    }
    const rows = await repository.metrics(organizationId, {
      ...range,
      campaignId: query.campaignId,
      channel: query.channel,
    });
    const names = await repository.campaignNames(organizationId, [
      ...new Set(rows.map((row) => row.campaign_id)),
    ]);
    return {
      data: aggregateMetrics(rows, names, range, query.groupBy),
      meta: { ...range, generatedAt: this.now().toISOString() },
    };
  }

  /** Recomputes the summary now (default: the window the scheduled refresh covers). */
  async refresh(
    principal: Principal,
    body: { from?: string | undefined; to?: string | undefined },
  ): Promise<{ from: string; to: string; refreshedAt: string }> {
    const organizationId = this.organizationOf(principal);
    const repository = new EngagementRepository(this.deps.db);
    const today = dayInZone(this.now(), this.deps.timeZone);
    const attribution = await repository.maxAttributionDays(organizationId);
    const to = body.to ?? today;
    const from = body.from ?? addDays(to, -(attribution + 2));
    const range = this.range(from, to);
    await this.deps.sweep.refreshRange(organizationId, range.from, range.to);
    return { ...range, refreshedAt: this.now().toISOString() };
  }
}
