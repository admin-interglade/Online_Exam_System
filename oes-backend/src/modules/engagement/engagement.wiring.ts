import type { AppDependencies } from '../../app.js';

import { EngagementRunner, type RunnerDeps } from './engagement.runner.js';
import { EngagementCampaignsService } from './engagement.service.js';
import { EngagementSweepService } from './engagement.sweep.js';
import { EngagementMetricsService } from './engagement-metrics.service.js';
import { EngagementStudentService } from './engagement-student.service.js';

/** Builds the module's services from the application dependencies (one place, used by routes and jobs). */

export const EngagementPermissions = {
  CAMPAIGNS_READ: 'engagement-campaigns:read',
  CAMPAIGNS_MANAGE: 'engagement-campaigns:manage',
  METRICS_READ: 'engagement-metrics:read',
  USE: 'engagement:use',
} as const;

function runnerDeps(deps: AppDependencies): RunnerDeps {
  return {
    db: deps.db,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'engagement' }),
    timeZone: deps.config.publicSite.timeZone,
    publicBaseUrl: deps.config.admitCards.publicBaseUrl,
    smsMaxAttempts: deps.config.messaging.maxAttempts,
    batchSize: deps.config.engagement.sweepBatchSize,
  };
}

export function engagementSweep(deps: AppDependencies): EngagementSweepService {
  return new EngagementSweepService({
    ...runnerDeps(deps),
    sweepIntervalMs: deps.config.engagement.sweepIntervalMinutes * 60_000,
  });
}

export function engagementCampaigns(deps: AppDependencies): EngagementCampaignsService {
  return new EngagementCampaignsService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
    runner: new EngagementRunner(runnerDeps(deps)),
  });
}

export function engagementMetrics(deps: AppDependencies): EngagementMetricsService {
  return new EngagementMetricsService({
    db: deps.db,
    timeZone: deps.config.publicSite.timeZone,
    sweep: engagementSweep(deps),
  });
}

export function engagementStudent(deps: AppDependencies): EngagementStudentService {
  return new EngagementStudentService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  });
}
