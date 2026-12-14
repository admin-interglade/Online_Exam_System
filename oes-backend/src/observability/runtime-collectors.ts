import { type Kysely, sql } from 'kysely';

import type { CacheService } from '../common/cache/index.js';
import type { Database } from '../database/schema.js';

import { M } from './metric-names.js';
import type { MetricsRecorder } from './metrics.js';

/** Levels with an online attempt. Anything else is reported as `OTHER`, never as an id. */
const LEVELS = ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const;

export interface ActiveSessionCounts {
  readonly byLevel: Readonly<Record<string, number>>;
  readonly students: number;
}

/**
 * Running exam attempts, from server state only (`exam_attempts`, not browser heartbeats): status
 * IN_PROGRESS and not past `expires_at`. Grouped by exam level; the student count is distinct
 * students, so a student with two windows counts once. No exam, attempt or student id is returned.
 */
export async function countActiveSessions(db: Kysely<Database>): Promise<ActiveSessionCounts> {
  const rows = await sql<{ level: string | null; attempts: string; students: string }>`
    select 'LEVEL_' || el.sequence::text as level,
           count(*)::text as attempts,
           count(distinct a.student_id)::text as students
    from exam_attempts a
    join exams e on e.id = a.exam_id
    left join exam_levels el on el.id = e.exam_level_id
    where a.status = 'IN_PROGRESS' and a.expires_at > now()
    group by 1
  `.execute(db);
  const byLevel: Record<string, number> = Object.fromEntries(LEVELS.map((level) => [level, 0]));
  let students = 0;
  for (const row of rows.rows) {
    const level =
      row.level && (LEVELS as readonly string[]).includes(row.level) ? row.level : 'OTHER';
    byLevel[level] = (byLevel[level] ?? 0) + Number(row.attempts);
    students += Number(row.students);
  }
  return { byLevel, students };
}

/**
 * Gauges refreshed when `/metrics` is scraped, with a short cache so several scrapers (or a
 * manual refresh) cannot turn into several queries a second. Failures keep the last values.
 */
export function registerRuntimeCollectors(options: {
  readonly metrics: MetricsRecorder;
  readonly db: Kysely<Database>;
  readonly cache: CacheService;
  readonly sessionCacheMs?: number;
  readonly redisCacheMs?: number;
}): void {
  const { metrics, db, cache } = options;
  const sessionCacheMs = options.sessionCacheMs ?? 15_000;
  const redisCacheMs = options.redisCacheMs ?? 30_000;
  let sessionsAt = 0;
  let redisAt = 0;
  let redisEvicted = 0;
  let redisExpired = 0;

  metrics.addCollector?.(async () => {
    const now = Date.now();
    if (now - sessionsAt >= sessionCacheMs) {
      sessionsAt = now;
      const counts = await countActiveSessions(db);
      for (const [level, value] of Object.entries(counts.byLevel)) {
        metrics.gauge(M.examActiveAttempts, value, { level });
      }
      metrics.gauge(M.examActiveStudents, counts.students);
    }
  });

  if (cache.enabled) {
    metrics.addCollector?.(async () => {
      const now = Date.now();
      if (now - redisAt < redisCacheMs) return;
      redisAt = now;
      const stats = await cache.serverStats();
      metrics.gauge(M.redisUp, stats ? 1 : 0);
      if (!stats) return;
      metrics.gauge(M.redisConnectedClients, stats.connectedClients);
      metrics.gauge(M.redisMemoryUsed, stats.usedMemoryBytes);
      // INFO counters only grow: the increase since the last read feeds the counter.
      if (stats.evictedKeys >= redisEvicted) {
        metrics.increment(M.redisEvictedKeys, undefined, stats.evictedKeys - redisEvicted);
      }
      if (stats.expiredKeys >= redisExpired) {
        metrics.increment(M.redisExpiredKeys, undefined, stats.expiredKeys - redisExpired);
      }
      redisEvicted = stats.evictedKeys;
      redisExpired = stats.expiredKeys;
    });
  }
}
