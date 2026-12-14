import { createHash } from 'node:crypto';

/**
 * Cache key catalog (docs/caching.md "Key naming"). Every key the application writes is built
 * here, so the convention `{domain}:{entity}:{identifier}:{resource}:{version}` is applied in one
 * place and every key pattern is documented next to its builder.
 *
 * Keys carry identifiers (UUIDs, versions, a filter hash), never personal data or secrets. The
 * environment prefix (`REDIS_KEY_PREFIX`, e.g. `oes:`) is added by the CacheService.
 */

/** Cache categories: metrics, hit ratios and TTL policies are tracked per category. */
export const CACHE_CATEGORIES = [
  'exam_paper',
  'exam_config',
  'exam_session',
  'leaderboard',
  'dashboard',
  'config',
  'lock',
  'other',
] as const;
export type CacheCategory = (typeof CACHE_CATEGORIES)[number];

/**
 * A key is lowercase namespaces and identifier segments separated by ":". Glob characters,
 * whitespace and control characters are refused, so a key can never be (or match) a pattern.
 */
const KEY_PATTERN = /^[a-z][a-z0-9-]*(?::[A-Za-z0-9._-]+)+$/;
export const MAX_KEY_LENGTH = 256;

export function isValidCacheKey(key: string): boolean {
  return key.length <= MAX_KEY_LENGTH && KEY_PATTERN.test(key);
}

/** The category a key belongs to, from its namespace. */
export function categoryOf(key: string): CacheCategory {
  if (key.startsWith('lock:')) return 'lock';
  if (key.startsWith('exam:attempt:')) return 'exam_session';
  if (/^exam:[^:]+:paper(?::|$)/.test(key)) return 'exam_paper';
  if (/^exam:[^:]+:config(?::|$)/.test(key)) return 'exam_config';
  if (key.startsWith('leaderboard:')) return 'leaderboard';
  if (key.startsWith('dashboard:')) return 'dashboard';
  if (key.startsWith('config:')) return 'config';
  return 'other';
}

/** Canonical JSON (sorted keys, undefined dropped) so equal filters always hash the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) result[key] = canonical(entry);
  }
  return result;
}

/** Short stable hash of a filter object: keeps keys bounded and filter values out of key names. */
export function filterHash(filters: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(filters ?? {})))
    .digest('hex')
    .slice(0, 16);
}

export type DashboardScope = 'portal-admin' | 'school-admin' | 'organization-admin';

export const CacheKeys = {
  /** Exam configuration (template version, sections, marking) at one exam config version. */
  examConfig: (examId: string, configVersion: number) => `exam:${examId}:config:v${configVersion}`,

  /** The single paper every student of a fixed-question exam receives. */
  examPaperCommon: (examId: string, paperVersion: number) =>
    `exam:${examId}:paper:v${paperVersion}`,

  /**
   * A student's own paper (randomized exams). The snapshot id distinguishes the papers of
   * successive attempts of the same student at the same paper version.
   */
  examPaperStudent: (examId: string, paperVersion: number, studentId: string, snapshotId: string) =>
    `exam:${examId}:paper:v${paperVersion}:student:${studentId}:${snapshotId}`,

  /** Published-results summary of one exam (participant count). */
  leaderboardSummary: (examId: string) => `leaderboard:${examId}:overall:summary`,
  leaderboardPattern: (examId: string) => `leaderboard:${examId}:*`,

  /**
   * One page of a published leaderboard snapshot (docs/leaderboard-api.md). The snapshot id is
   * immutable, so a recalculated or republished ranking is a new snapshot and a new key; the
   * filter hash covers scope, filters, page, page size and the name display mode.
   */
  leaderboardPage: (snapshotId: string, filters: unknown) =>
    `leaderboard:snapshot:${snapshotId}:page:${filterHash(filters)}`,
  leaderboardSnapshotPattern: (snapshotId: string) => `leaderboard:snapshot:${snapshotId}:*`,

  /**
   * One dashboard widget for one tenant scope and filter set. The organization (and school)
   * always come from the session, so two tenants can never share an entry.
   */
  dashboard: (
    scope: DashboardScope,
    organizationId: string,
    schoolId: string | null,
    widget: string,
    filters: unknown,
  ) => `dashboard:${scope}:${organizationId}:${schoolId ?? 'all'}:${widget}:${filterHash(filters)}`,
  dashboardOrganizationPattern: (organizationId: string) => `dashboard:*:${organizationId}:*`,

  /** One effective tenant setting (organization, optionally school, then the setting key). */
  tenantSetting: (organizationId: string, schoolId: string | null, settingKey: string) =>
    `config:org:${organizationId}:school:${schoolId ?? 'none'}:setting:${settingKey}`,
  tenantSettingsPattern: (organizationId: string) => `config:org:${organizationId}:*`,

  /** Distributed lock guarding the load of another key (stampede protection). */
  lock: (key: string) => `lock:${key}`,
} as const;

/**
 * Patterns `deleteByPattern` accepts: a known namespace and at least one literal identifier, so
 * no call can sweep the whole keyspace or another environment.
 */
export function isSafeDeletePattern(pattern: string): boolean {
  if (pattern.length > MAX_KEY_LENGTH) return false;
  if (!/^[A-Za-z0-9._:*-]+$/.test(pattern)) return false;
  const segments = pattern.split(':');
  const [namespace] = segments;
  if (!namespace || !['exam', 'leaderboard', 'dashboard', 'config'].includes(namespace)) {
    return false;
  }
  // At least one segment that is a literal identifier (a UUID-sized value, not a wildcard).
  return segments.slice(1).some((segment) => !segment.includes('*') && segment.length >= 8);
}
