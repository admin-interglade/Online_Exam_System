import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { ReportingPeriod } from '../admin-dashboard/index.js';
import { rate } from '../school-admin-dashboard/index.js';

/**
 * Calculation rules of the Organization Admin dashboard (ADR 0015). Pure functions, unit-tested
 * in tests/unit/organization-dashboard-rules.test.ts and documented in
 * docs/organization-dashboard-api.md. Periods, rates and the ranking threshold are shared with
 * the School Admin dashboard so both show the same numbers. Values marked "to confirm" are
 * provisional.
 */

/** The authenticated Organization Admin's organization. Never read from the request. */
export interface OrganizationScope {
  readonly organizationId: string;
}

/** The organization comes from the session only; a principal without one gets 403. */
export function requireOrganizationScope(principal: Principal): OrganizationScope {
  const tenant = principal.tenant;
  if (!tenant?.organizationId) throw AppError.forbidden(undefined, 'no-organization-scope');
  return { organizationId: tenant.organizationId };
}

// --- registration funnel ------------------------------------------------------------------------

export const FUNNEL_STAGES = ['REGISTERED', 'PAID', 'APPEARED', 'QUALIFIED'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export interface FunnelCounts {
  readonly registered: number;
  readonly paid: number;
  readonly appeared: number;
  readonly qualified: number;
}

/**
 * The cohort funnel: every stage is a subset of the one before (paid ⊆ registered, appeared ⊆
 * paid, qualified ⊆ appeared), so conversions are never above 100 %. Each stage gives its
 * conversion from the previous stage and from Registered, naming the denominator. A rate with a
 * zero denominator is `null` ("no data"), never 0 %.
 */
export function funnelStages(counts: FunnelCounts) {
  const values: readonly number[] = [
    counts.registered,
    counts.paid,
    counts.appeared,
    counts.qualified,
  ];
  return FUNNEL_STAGES.map((stage, index) => {
    const count = values[index] ?? 0;
    const previous = index === 0 ? null : (values[index - 1] ?? 0);
    return {
      stage,
      count,
      fromPrevious:
        index === 0
          ? null
          : {
              denominatorStage: FUNNEL_STAGES[index - 1] ?? 'REGISTERED',
              denominator: previous ?? 0,
              rate: rate(count, previous ?? 0),
            },
      fromRegistered:
        index === 0
          ? null
          : {
              denominatorStage: 'REGISTERED' as const,
              denominator: counts.registered,
              rate: rate(count, counts.registered),
            },
    };
  });
}

// --- trends -----------------------------------------------------------------------------------

/** Ranges up to this many days are shown per day; longer ones per ISO week (Monday start). */
export const DAILY_TREND_MAX_DAYS = 62;

export type TrendGranularity = 'DAY' | 'WEEK';

export function trendGranularity(days: number): TrendGranularity {
  return days <= DAILY_TREND_MAX_DAYS ? 'DAY' : 'WEEK';
}

const DAY_MS = 86_400_000;

/**
 * Every bucket start of `period` (days, or Mondays on or before `from` for weeks), so periods
 * without registrations show as explicit zeros rather than gaps.
 */
export function trendBuckets(period: ReportingPeriod, granularity: TrendGranularity): string[] {
  const start = new Date(`${period.from}T00:00:00Z`);
  const end = new Date(`${period.to}T00:00:00Z`);
  const step = granularity === 'DAY' ? 1 : 7;
  const first =
    granularity === 'DAY'
      ? start
      : new Date(start.getTime() - ((start.getUTCDay() + 6) % 7) * DAY_MS);
  const buckets: string[] = [];
  for (let at = first.getTime(); at <= end.getTime(); at += step * DAY_MS) {
    buckets.push(new Date(at).toISOString().slice(0, 10));
  }
  return buckets;
}

// --- participation and pass rates -----------------------------------------------------------

export interface ParticipationCounts {
  /** CONFIRMED registrations (paid and entitled to sit). */
  readonly registered: number;
  /** Of those, students who started at least one attempt. */
  readonly appeared: number;
  /** Of those registered, students with a PUBLISHED result. */
  readonly resultsPublished: number;
  /** Of those, students whose published result is PASS. */
  readonly passed: number;
}

export function participation(counts: ParticipationCounts) {
  const failed = counts.resultsPublished - counts.passed;
  return {
    ...counts,
    absent: counts.registered - counts.appeared,
    failed,
    /** Results computed but not published (or not computed yet) for students who appeared. */
    resultsPending: Math.max(counts.appeared - counts.resultsPublished, 0),
    participationRate: rate(counts.appeared, counts.registered),
    passRate: rate(counts.passed, counts.resultsPublished),
  };
}

export function addParticipation(
  a: ParticipationCounts,
  b: ParticipationCounts,
): ParticipationCounts {
  return {
    registered: a.registered + b.registered,
    appeared: a.appeared + b.appeared,
    resultsPublished: a.resultsPublished + b.resultsPublished,
    passed: a.passed + b.passed,
  };
}

export const NO_PARTICIPATION: ParticipationCounts = {
  registered: 0,
  appeared: 0,
  resultsPublished: 0,
  passed: 0,
};

// --- top schools ------------------------------------------------------------------------------

export const RANKING_METRICS = ['performance', 'participation'] as const;
export type RankingMetric = (typeof RANKING_METRICS)[number];

/**
 * Minimum CONFIRMED registrations for a school to be ranked by participation, mirroring the
 * minimum results for performance: a school with two registrations and two attendances must not
 * top the table at 100 %. To confirm.
 */
export const MIN_PARTICIPATION_REGISTRATIONS = 5;

/** Proctoring events of these severities count as incidents; INFO events are reported apart. */
export const INCIDENT_SEVERITIES = ['WARNING', 'CRITICAL'] as const;
export const PROCTORING_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export const REVIEW_STATUSES = ['PENDING', 'CLEARED', 'FLAGGED'] as const;
