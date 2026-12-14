import type { Logger } from 'pino';

import type { AppConfig } from '../../config/index.js';
import type { MetricsRecorder } from '../../observability/metrics.js';

import { CacheService } from './cache-service.js';
import { DisabledCacheStore } from './cache-store.js';
import { RedisCacheStore } from './redis-cache-store.js';

export {
  CACHE_CATEGORIES,
  type CacheCategory,
  CacheKeys,
  categoryOf,
  type DashboardScope,
  filterHash,
} from './cache-keys.js';
export {
  type CacheHealth,
  CacheService,
  type CacheStatsSnapshot,
  hitRatioPercent,
} from './cache-service.js';
export { type CacheStore, DisabledCacheStore } from './cache-store.js';

/**
 * TTL per cache category, in seconds (docs/caching.md "TTL policy"). Values come from the
 * environment so load tests can tune them without a code change.
 */
export interface CacheTtlPolicy {
  readonly examConfig: number;
  /** Added after the exam (or attempt) ends, so a paper outlives every attempt that uses it. */
  readonly examPaperBuffer: number;
  readonly leaderboard: number;
  readonly dashboard: number;
  readonly config: number;
}

export function cacheTtlPolicy(config: AppConfig): CacheTtlPolicy {
  return config.cache.ttlSeconds;
}

/**
 * TTL of an exam paper entry: until `endsAt` plus the buffer, never less than the buffer (an
 * attempt being resumed right at its deadline still finds its paper).
 */
export function paperTtlSeconds(endsAt: Date, now: Date, policy: CacheTtlPolicy): number {
  const remaining = Math.ceil((endsAt.getTime() - now.getTime()) / 1_000);
  return Math.max(policy.examPaperBuffer, remaining + policy.examPaperBuffer);
}

/** Builds the process's CacheService: Redis when REDIS_URL is set, else the disabled store. */
export function createCacheService(
  config: AppConfig,
  logger: Logger,
  metrics: MetricsRecorder,
): CacheService {
  const redis = config.cache.redis;
  const store = redis
    ? new RedisCacheStore({
        url: redis.url,
        cluster: redis.cluster,
        connectTimeoutMs: redis.connectTimeoutMs,
        commandTimeoutMs: redis.commandTimeoutMs,
        logger: logger.child({ component: 'redis' }),
      })
    : new DisabledCacheStore();
  return new CacheService({
    store,
    keyPrefix: config.cache.keyPrefix,
    breaker: config.cache.breaker,
    ttlJitterPercent: config.cache.ttlJitterPercent,
    logger,
    metrics,
  });
}

/** A CacheService that never caches (tests and tools that build dependencies by hand). */
export function disabledCacheService(logger: Logger, metrics: MetricsRecorder): CacheService {
  return new CacheService({
    store: new DisabledCacheStore(),
    keyPrefix: 'oes:',
    breaker: { failureThreshold: 5, openMs: 10_000 },
    ttlJitterPercent: 0,
    logger,
    metrics,
  });
}
