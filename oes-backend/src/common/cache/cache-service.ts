import { randomUUID } from 'node:crypto';

import type { Logger } from 'pino';

import type { MetricsRecorder } from '../../observability/metrics.js';
import { delay } from '../utils/async.js';

import {
  CACHE_CATEGORIES,
  type CacheCategory,
  CacheKeys,
  categoryOf,
  isSafeDeletePattern,
  isValidCacheKey,
} from './cache-keys.js';
import type { CacheStore, RedisServerStats } from './cache-store.js';
import { type BreakerState, CircuitBreaker } from './circuit-breaker.js';

/**
 * The application's only door to Redis (docs/caching.md). Modules call this service; none of
 * them sees Redis commands, connection handling or serialization.
 *
 * Contract:
 * - Redis is a performance layer. Every read path has a loader that reads the source of truth
 *   (PostgreSQL), and a cache failure is never an application failure: reads become misses,
 *   writes and invalidations are skipped (and counted), and the circuit breaker stops calling
 *   Redis while it is down. `getOrSet` therefore always returns the loader's value when Redis is
 *   unavailable.
 * - Values are JSON. Cache only JSON-safe data (ISO strings, not Date objects).
 * - Every key gets a TTL. Callers pass the category TTL from `CacheTtlPolicy`; jitter (up to
 *   CACHE_TTL_JITTER_PERCENT, only ever shortening) spreads expiries of keys written together.
 * - Invalidate only after the PostgreSQL transaction committed, and never roll back business work
 *   because an invalidation failed: it is logged and counted, and the TTL bounds the staleness.
 */

export interface CacheServiceOptions {
  readonly store: CacheStore;
  /** Environment prefix, e.g. `oes:`. */
  readonly keyPrefix: string;
  readonly breaker: { readonly failureThreshold: number; readonly openMs: number };
  readonly ttlJitterPercent: number;
  readonly logger: Logger;
  readonly metrics: MetricsRecorder;
  readonly random?: () => number;
  readonly now?: () => number;
}

export interface GetOptions<T> {
  /** Validates a cached value; a value that fails is treated as a miss and removed. */
  readonly parse?: (value: unknown) => T;
}

export interface SetOptions {
  /** Apply TTL jitter (default true). */
  readonly jitter?: boolean;
}

export interface GetOrSetOptions<T> extends GetOptions<T>, SetOptions {
  readonly ttlSeconds: number;
  /**
   * Take a short distributed lock so only one instance loads a missing key while the others
   * wait briefly for its result (use for hot keys). Single-flight inside this process is always on.
   */
  readonly lock?: boolean;
  /** Decides whether a loaded value is cached (default: anything but null/undefined). */
  readonly shouldCache?: (value: T) => boolean;
}

export interface CategoryStats {
  hits: number;
  misses: number;
  /** Lookups that skipped Redis (disabled, or circuit open). */
  bypassed: number;
  errors: number;
  writes: number;
  writeFailures: number;
  invalidations: number;
  invalidationFailures: number;
}

export interface CacheStatsSnapshot {
  readonly enabled: boolean;
  readonly breaker: BreakerState;
  readonly categories: Readonly<
    Record<CacheCategory, CategoryStats & { hitRatioPercent: number | null }>
  >;
}

export interface CacheHealth {
  readonly status: 'healthy' | 'unhealthy' | 'disabled';
  readonly latencyMs: number | null;
}

type Attempt<R> = { readonly ok: true; readonly value: R } | { readonly ok: false };

const LOCK_TTL_MS = 5_000;
const LOCK_WAIT_STEP_MS = 50;
const LOCK_WAIT_STEPS = 6;

function emptyStats(): CategoryStats {
  return {
    hits: 0,
    misses: 0,
    bypassed: 0,
    errors: 0,
    writes: 0,
    writeFailures: 0,
    invalidations: 0,
    invalidationFailures: 0,
  };
}

/** Hit ratio = hits / (hits + misses) * 100, over lookups that reached Redis. */
export function hitRatioPercent(stats: Pick<CategoryStats, 'hits' | 'misses'>): number | null {
  const total = stats.hits + stats.misses;
  return total === 0 ? null : Math.round((stats.hits / total) * 10_000) / 100;
}

export class CacheService {
  private readonly breaker: CircuitBreaker;
  private readonly stats = new Map<CacheCategory, CategoryStats>(
    CACHE_CATEGORIES.map((category) => [category, emptyStats()]),
  );
  /** Loads in progress in this process, by key: concurrent misses share one load. */
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly log: Logger;

  constructor(private readonly options: CacheServiceOptions) {
    this.log = options.logger.child({ component: 'cache' });
    this.breaker = new CircuitBreaker({
      failureThreshold: options.breaker.failureThreshold,
      openMs: options.breaker.openMs,
      ...(options.now ? { now: options.now } : {}),
      onStateChange: (state) => {
        options.metrics.gauge(
          'oes_cache_breaker_state',
          state === 'CLOSED' ? 0 : state === 'OPEN' ? 2 : 1,
        );
        if (state === 'OPEN') {
          this.log.warn('cache circuit opened: reading from PostgreSQL until Redis recovers');
        } else if (state === 'CLOSED') {
          this.log.info('cache circuit closed: Redis is in use again');
        }
      },
    });
  }

  /** Whether a Redis store is configured (false = every call goes to the source of truth). */
  get enabled(): boolean {
    return this.options.store.enabled;
  }

  get breakerState(): BreakerState {
    return this.breaker.state;
  }

  // --- plumbing ---------------------------------------------------------------------------------

  private stat(category: CacheCategory): CategoryStats {
    let entry = this.stats.get(category);
    if (!entry) {
      entry = emptyStats();
      this.stats.set(category, entry);
    }
    return entry;
  }

  private count(category: CacheCategory, outcome: string, field: keyof CategoryStats, by = 1) {
    this.stat(category)[field] += by;
    this.options.metrics.increment('oes_cache_operations_total', { category, outcome }, by);
  }

  private fullKey(key: string): string {
    if (!isValidCacheKey(key)) throw new Error(`invalid cache key: ${key.slice(0, 64)}`);
    return `${this.options.keyPrefix}${key}`;
  }

  private ttlMs(ttlSeconds: number, jitter: boolean): number {
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('cache TTL must be a positive number of seconds');
    }
    const base = Math.round(ttlSeconds * 1_000);
    if (!jitter || this.options.ttlJitterPercent === 0) return base;
    const random = this.options.random ? this.options.random() : Math.random();
    // Only ever shortens: a policy's TTL stays an upper bound on staleness.
    return Math.max(1_000, Math.round(base * (1 - (random * this.options.ttlJitterPercent) / 100)));
  }

  /** Runs one store call behind the breaker. Never throws. */
  private async attempt<R>(
    operation: string,
    category: CacheCategory,
    call: (store: CacheStore) => Promise<R>,
  ): Promise<Attempt<R>> {
    const { store, metrics } = this.options;
    if (!store.enabled || !this.breaker.allow()) {
      this.count(category, 'bypass', 'bypassed');
      return { ok: false };
    }
    const started = performance.now();
    try {
      const value = await call(store);
      this.breaker.success();
      metrics.observe('oes_cache_command_duration_seconds', (performance.now() - started) / 1_000, {
        operation,
      });
      return { ok: true, value };
    } catch (error: unknown) {
      this.breaker.failure();
      this.count(category, 'error', 'errors');
      metrics.increment('oes_cache_failures_total', { operation });
      this.log.debug(
        { operation, category, errorMessage: error instanceof Error ? error.message : 'unknown' },
        'cache operation failed',
      );
      return { ok: false };
    }
  }

  private decode<T>(key: string, raw: string, parse?: (value: unknown) => T): T | undefined {
    try {
      const value: unknown = JSON.parse(raw);
      return parse ? parse(value) : (value as T);
    } catch {
      // Corrupt or outdated shape: drop it so the next read repopulates from the source.
      this.log.warn({ category: categoryOf(key) }, 'discarding unreadable cache entry');
      void this.delete(key);
      return undefined;
    }
  }

  // --- reads ------------------------------------------------------------------------------------

  /** The cached value, or undefined on a miss or any cache failure. */
  async get<T>(key: string, options: GetOptions<T> = {}): Promise<T | undefined> {
    return this.lookup(key, options, true);
  }

  /** `count: false` reads without touching hit/miss statistics (lock-wait polling). */
  private async lookup<T>(
    key: string,
    options: GetOptions<T>,
    count: boolean,
  ): Promise<T | undefined> {
    const category = categoryOf(key);
    const full = this.fullKey(key);
    const result = await this.attempt('get', category, (store) => store.get(full));
    if (!result.ok) return undefined;
    const value = result.value === null ? undefined : this.decode(key, result.value, options.parse);
    if (count) {
      if (value === undefined) this.count(category, 'miss', 'misses');
      else this.count(category, 'hit', 'hits');
    }
    return value;
  }

  /** Several keys in one round trip. Missing and unreadable keys are absent from the map. */
  async getMany<T>(keys: readonly string[], options: GetOptions<T> = {}): Promise<Map<string, T>> {
    const found = new Map<string, T>();
    if (keys.length === 0) return found;
    const category = categoryOf(keys[0] ?? '');
    const fullKeys = keys.map((key) => this.fullKey(key));
    const result = await this.attempt('mget', category, (store) => store.mget(fullKeys));
    if (!result.ok) return found;
    result.value.forEach((raw, index) => {
      const key = keys[index];
      if (key === undefined) return;
      const value = raw === null ? undefined : this.decode(key, raw, options.parse);
      if (value === undefined) {
        this.count(categoryOf(key), 'miss', 'misses');
      } else {
        this.count(categoryOf(key), 'hit', 'hits');
        found.set(key, value);
      }
    });
    return found;
  }

  async exists(key: string): Promise<boolean> {
    const full = this.fullKey(key);
    const result = await this.attempt('exists', categoryOf(key), (store) => store.exists([full]));
    return result.ok && result.value > 0;
  }

  /** How many of the keys exist (0 when Redis is unavailable). */
  async countExisting(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const fullKeys = keys.map((key) => this.fullKey(key));
    const result = await this.attempt('exists', categoryOf(keys[0] ?? ''), (store) =>
      store.exists(fullKeys),
    );
    return result.ok ? result.value : 0;
  }

  // --- writes -----------------------------------------------------------------------------------

  /** Stores a JSON value with a TTL. Resolves false when it could not be cached. */
  async set(key: string, value: unknown, ttlSeconds: number, options: SetOptions = {}) {
    const category = categoryOf(key);
    const full = this.fullKey(key);
    const ttl = this.ttlMs(ttlSeconds, options.jitter ?? true);
    const payload = JSON.stringify(value);
    const result = await this.attempt('set', category, (store) => store.set(full, payload, ttl));
    if (result.ok) this.count(category, 'write', 'writes');
    else if (this.enabled) this.count(category, 'write_failure', 'writeFailures');
    return result.ok;
  }

  /** Pipelined writes; resolves how many were stored. */
  async setMany(
    entries: readonly { key: string; value: unknown; ttlSeconds: number }[],
    options: SetOptions = {},
  ): Promise<number> {
    if (entries.length === 0) return 0;
    const category = categoryOf(entries[0]?.key ?? '');
    const prepared = entries.map((entry) => ({
      key: this.fullKey(entry.key),
      value: JSON.stringify(entry.value),
      ttlMs: this.ttlMs(entry.ttlSeconds, options.jitter ?? true),
    }));
    const result = await this.attempt('set_many', category, (store) => store.setMany(prepared));
    const written = result.ok ? result.value : 0;
    if (written > 0) this.count(category, 'write', 'writes', written);
    if (this.enabled && written < entries.length) {
      this.count(category, 'write_failure', 'writeFailures', entries.length - written);
    }
    return written;
  }

  /**
   * Removes keys (an invalidation). Resolves false when Redis could not be reached: the caller
   * has already committed, so this is only logged and counted, and the TTL bounds staleness.
   */
  async delete(...keys: string[]): Promise<boolean> {
    if (keys.length === 0) return true;
    const category = categoryOf(keys[0] ?? '');
    const fullKeys = keys.map((key) => this.fullKey(key));
    const result = await this.attempt('delete', category, (store) => store.del(fullKeys));
    this.recordInvalidation(category, result.ok);
    return result.ok;
  }

  /**
   * Deletes every key matching a glob pattern inside one namespace with at least one literal
   * identifier (e.g. `dashboard:*:<organizationId>:*`). Uses SCAN, never KEYS.
   */
  async deleteByPattern(pattern: string): Promise<boolean> {
    if (!isSafeDeletePattern(pattern)) throw new Error('unsafe cache delete pattern');
    const category = categoryOf(pattern.replace(/\*/g, 'x'));
    const full = `${this.options.keyPrefix}${pattern}`;
    const result = await this.attempt('delete_pattern', category, (store) =>
      store.deleteMatching(full),
    );
    this.recordInvalidation(category, result.ok);
    return result.ok;
  }

  private recordInvalidation(category: CacheCategory, ok: boolean): void {
    if (!this.enabled) return;
    if (ok) {
      this.count(category, 'invalidation', 'invalidations');
      return;
    }
    this.count(category, 'invalidation_failure', 'invalidationFailures');
    this.log.warn({ category }, 'cache invalidation failed; entries expire with their TTL');
  }

  // --- cache-aside ------------------------------------------------------------------------------

  /**
   * Cache-aside read: the cached value, else the loader's value (which is then cached). Concurrent
   * misses in this process share one load; with `lock`, instances also coordinate through a short
   * Redis lock. Loader errors propagate and are never cached. Redis failures never propagate.
   */
  async getOrSet<T>(
    key: string,
    loader: () => Promise<T>,
    ttl: number | GetOrSetOptions<T>,
  ): Promise<T> {
    const options: GetOrSetOptions<T> = typeof ttl === 'number' ? { ttlSeconds: ttl } : ttl;
    const cached = await this.get(key, options);
    if (cached !== undefined) return cached;

    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    const load = this.loadAndStore(key, loader, options).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, load);
    return load;
  }

  private async loadAndStore<T>(
    key: string,
    loader: () => Promise<T>,
    options: GetOrSetOptions<T>,
  ): Promise<T> {
    const store = async (value: T) => {
      const cacheable = options.shouldCache
        ? options.shouldCache(value)
        : value !== null && value !== undefined;
      if (cacheable) {
        await this.set(
          key,
          value,
          options.ttlSeconds,
          options.jitter === undefined ? {} : { jitter: options.jitter },
        );
      }
      return value;
    };

    if (!options.lock || !this.enabled || this.breaker.state !== 'CLOSED') {
      return store(await loader());
    }

    const lockKey = this.fullKey(CacheKeys.lock(key));
    const token = randomUUID();
    const acquired = await this.attempt('lock', 'lock', (cache) =>
      cache.setIfAbsent(lockKey, token, LOCK_TTL_MS),
    );
    if (!acquired.ok || acquired.value) {
      // We hold the lock (or Redis is unavailable, so there is nothing to coordinate on).
      try {
        return await store(await loader());
      } finally {
        if (acquired.ok)
          void this.attempt('unlock', 'lock', (cache) => cache.delIfEquals(lockKey, token));
      }
    }

    // Another instance is loading: wait briefly for its value, then load ourselves anyway so a
    // slow or dead lock holder can never block the request beyond ~300 ms.
    for (let step = 0; step < LOCK_WAIT_STEPS; step += 1) {
      await delay(LOCK_WAIT_STEP_MS);
      const value = await this.lookup(key, options, false);
      if (value !== undefined) return value;
    }
    return store(await loader());
  }

  // --- operations -------------------------------------------------------------------------------

  /** PING with latency. Bypasses the breaker so it observes Redis itself. */
  async healthCheck(): Promise<CacheHealth> {
    if (!this.enabled) return { status: 'disabled', latencyMs: null };
    const started = performance.now();
    try {
      await this.options.store.ping();
      const latencyMs = Math.round((performance.now() - started) * 100) / 100;
      this.options.metrics.observe('oes_cache_ping_duration_seconds', latencyMs / 1_000);
      return { status: 'healthy', latencyMs };
    } catch {
      return { status: 'unhealthy', latencyMs: null };
    }
  }

  /** Redis INFO totals for the metrics endpoint, or null when disabled or unavailable. Bypasses the breaker. */
  async serverStats(): Promise<RedisServerStats | null> {
    if (!this.enabled || !this.options.store.serverStats) return null;
    try {
      return await this.options.store.serverStats();
    } catch {
      return null;
    }
  }

  /** Redis `used_memory`, or null when disabled/unavailable. */
  async usedMemoryBytes(): Promise<number | null> {
    const result = await this.attempt('info', 'other', (store) => store.usedMemoryBytes());
    return result.ok ? result.value : null;
  }

  /** This instance's counters since start (the metrics backend aggregates across instances). */
  statsSnapshot(): CacheStatsSnapshot {
    const categories = Object.fromEntries(
      CACHE_CATEGORIES.map((category) => {
        const stats = { ...this.stat(category) };
        return [category, { ...stats, hitRatioPercent: hitRatioPercent(stats) }];
      }),
    ) as CacheStatsSnapshot['categories'];
    return { enabled: this.enabled, breaker: this.breaker.state, categories };
  }

  connect(): Promise<void> {
    return this.options.store.connect();
  }

  close(): Promise<void> {
    return this.options.store.close();
  }
}
