import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { currentPeriods, type ReportingPeriod, resolvePeriod } from '../admin-dashboard/index.js';

/**
 * Calculation rules of the School Admin dashboard. Pure functions, unit-tested in
 * tests/unit/school-admin-dashboard-rules.test.ts and documented in
 * docs/school-admin-dashboard-api.md. Values marked "to confirm" are provisional defaults.
 */

/** The authenticated School Admin's school. Never read from the request. */
export interface SchoolScope {
  readonly organizationId: string;
  readonly schoolId: string;
}

/**
 * The school comes from the session only (`users.school_id`, re-read on every request). A
 * principal without a school scope gets 403, so an organization-level admin who somehow held the
 * permission could not read one school's figures by accident.
 */
export function requireSchoolScope(principal: Principal): SchoolScope {
  const tenant = principal.tenant;
  if (!tenant?.schoolId) throw AppError.forbidden(undefined, 'no-school-scope');
  return { organizationId: tenant.organizationId, schoolId: tenant.schoolId };
}

/** Days in the default reporting period: the last 12 months, today included. To confirm. */
export const DEFAULT_PERIOD_DAYS = 365;

/**
 * Minimum results a school needs to be ranked. Fewer results make an average meaningless and
 * would let a school with one strong student top the table. To confirm.
 */
export const MIN_RANKING_RESULTS = 5;

const DAY_MS = 86_400_000;

/** The last {@link DEFAULT_PERIOD_DAYS} days ending today, in `timeZone`. */
export function defaultPeriod(now: Date, timeZone: string): ReportingPeriod {
  const { today } = currentPeriods(now, timeZone);
  const end = new Date(`${today.to}T00:00:00Z`);
  const start = new Date(end.getTime() - (DEFAULT_PERIOD_DAYS - 1) * DAY_MS);
  return { from: start.toISOString().slice(0, 10), to: today.to };
}

/**
 * The period a request asked for, or {@link defaultPeriod}. Same validation as the Portal Admin
 * dashboard: both dates or neither, `to ≥ from`, at most 366 days (400 otherwise).
 */
export function resolveSchoolPeriod(
  query: { readonly from?: string | undefined; readonly to?: string | undefined },
  now: Date,
  timeZone: string,
): ReportingPeriod {
  if (query.from === undefined && query.to === undefined) return defaultPeriod(now, timeZone);
  return resolvePeriod(query, now, timeZone);
}

/**
 * `numerator / denominator` as a percentage with one decimal (90.0, 66.7), or `null` when the
 * denominator is 0: "no data" is never shown as 0 %.
 */
export function rate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

/** A PostgreSQL `numeric` (returned as a string) as a number with two decimals, or `null`. */
export function toPercentage(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

export type RankingStatus = 'RANKED' | 'NO_RESULTS' | 'TOO_FEW_RESULTS';

/** Why the school is or is not in the ranking. */
export function rankingStatus(results: number, rank: number | null): RankingStatus {
  if (results === 0) return 'NO_RESULTS';
  if (results < MIN_RANKING_RESULTS || rank === null) return 'TOO_FEW_RESULTS';
  return 'RANKED';
}
