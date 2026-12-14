import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';

import {
  CacheKeys,
  categoryOf,
  filterHash,
  isSafeDeletePattern,
  isValidCacheKey,
} from '../../src/common/cache/cache-keys.js';
import { CacheService, hitRatioPercent } from '../../src/common/cache/cache-service.js';
import { DisabledCacheStore } from '../../src/common/cache/cache-store.js';
import { CircuitBreaker } from '../../src/common/cache/circuit-breaker.js';
import { paperTtlSeconds } from '../../src/common/cache/index.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import { fakeCacheService, FakeCacheStore } from '../helpers/fake-cache-store.js';
import { testConfig } from '../helpers/test-app.js';

const EXAM = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';

describe('cache keys', () => {
  it('builds versioned, namespaced keys and classifies them by category', () => {
    expect(CacheKeys.examConfig(EXAM, 5)).toBe(`exam:${EXAM}:config:v5`);
    expect(CacheKeys.examPaperCommon(EXAM, 12)).toBe(`exam:${EXAM}:paper:v12`);
    expect(categoryOf(CacheKeys.examConfig(EXAM, 5))).toBe('exam_config');
    expect(categoryOf(CacheKeys.examPaperCommon(EXAM, 1))).toBe('exam_paper');
    expect(categoryOf(CacheKeys.examPaperStudent(EXAM, 1, ORG, EXAM))).toBe('exam_paper');
    expect(categoryOf(CacheKeys.leaderboardSummary(EXAM))).toBe('leaderboard');
    expect(categoryOf(CacheKeys.dashboard('portal-admin', ORG, null, 'students', {}))).toBe(
      'dashboard',
    );
    expect(categoryOf(CacheKeys.tenantSetting(ORG, null, 'exam.system-requirements'))).toBe(
      'config',
    );
    expect(categoryOf(CacheKeys.lock('x:y'))).toBe('lock');
  });

  it('hashes filters canonically and keeps filter values out of the key', () => {
    expect(filterHash({ b: 1, a: '2' })).toBe(filterHash({ a: '2', b: 1, c: undefined }));
    expect(filterHash({ a: 1 })).not.toBe(filterHash({ a: 2 }));
    const key = CacheKeys.dashboard('school-admin', ORG, EXAM, 'payments', { from: '2026-01-01' });
    expect(key).not.toContain('2026-01-01');
    expect(isValidCacheKey(key)).toBe(true);
  });

  it('rejects keys that could act as patterns and unsafe delete patterns', () => {
    expect(isValidCacheKey('exam:*:config')).toBe(false);
    expect(isValidCacheKey('exam: 1')).toBe(false);
    expect(isValidCacheKey(`exam:${'x'.repeat(300)}`)).toBe(false);
    expect(isSafeDeletePattern('*')).toBe(false);
    expect(isSafeDeletePattern('dashboard:*')).toBe(false);
    expect(isSafeDeletePattern('sessions:*:abcdefgh')).toBe(false);
    expect(isSafeDeletePattern(CacheKeys.dashboardOrganizationPattern(ORG))).toBe(true);
    expect(isSafeDeletePattern(CacheKeys.leaderboardPattern(EXAM))).toBe(true);
  });
});

describe('paper TTL', () => {
  it('covers the rest of the exam plus the buffer, never less than the buffer', () => {
    const policy = testConfig().cache.ttlSeconds;
    const now = new Date('2026-12-12T10:00:00Z');
    expect(paperTtlSeconds(new Date('2026-12-12T11:00:00Z'), now, policy)).toBe(
      3_600 + policy.examPaperBuffer,
    );
    expect(paperTtlSeconds(new Date('2026-12-12T09:00:00Z'), now, policy)).toBe(
      policy.examPaperBuffer,
    );
  });
});

describe('CacheService', () => {
  it('reads through on a miss, caches with the TTL, and serves the next read from Redis', async () => {
    const { cache, store } = fakeCacheService();
    const loader = vi.fn(() => Promise.resolve({ value: 42 }));
    const key = CacheKeys.examConfig(EXAM, 1);

    await expect(cache.getOrSet(key, loader, 300)).resolves.toEqual({ value: 42 });
    await expect(cache.getOrSet(key, loader, 300)).resolves.toEqual({ value: 42 });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(store.ttlOf(`test:${key}`)).toBeLessThanOrEqual(300_000);
    expect(store.ttlOf(`test:${key}`)).toBeGreaterThan(299_000);
    const stats = cache.statsSnapshot().categories.exam_config;
    expect(stats).toMatchObject({ hits: 1, misses: 1, writes: 1 });
    expect(stats.hitRatioPercent).toBe(50);
  });

  it('never caches null by default and never caches loader errors', async () => {
    const { cache, store } = fakeCacheService();
    const key = CacheKeys.examConfig(EXAM, 2);
    await expect(cache.getOrSet(key, () => Promise.resolve(null), 60)).resolves.toBeNull();
    await expect(
      cache.getOrSet(key, () => Promise.reject(new Error('db down')), 60),
    ).rejects.toThrow('db down');
    expect(store.data.size).toBe(0);
  });

  it('collapses concurrent misses of one key into a single load (single flight)', async () => {
    const { cache } = fakeCacheService();
    let resolve: (value: number) => void = () => undefined;
    const loader = vi.fn(
      () =>
        new Promise<number>((done) => {
          resolve = done;
        }),
    );
    const key = CacheKeys.leaderboardSummary(EXAM);
    const requests = Array.from({ length: 50 }, () => cache.getOrSet(key, loader, 60));
    await new Promise((done) => setTimeout(done, 10));
    resolve(7);
    await expect(Promise.all(requests)).resolves.toEqual(Array.from({ length: 50 }, () => 7));
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('lets only the lock holder load across instances; the others read its value', async () => {
    const store = new FakeCacheStore();
    const a = fakeCacheService(store).cache;
    const b = fakeCacheService(store).cache;
    const key = CacheKeys.examPaperCommon(EXAM, 3);
    let release: () => void = () => undefined;
    const slow = vi.fn(
      () =>
        new Promise<string>((done) => {
          release = () => {
            done('paper');
          };
        }),
    );
    const other = vi.fn(() => Promise.resolve('paper'));

    const first = a.getOrSet(key, slow, { ttlSeconds: 60, lock: true });
    await new Promise((done) => setTimeout(done, 5));
    const second = b.getOrSet(key, other, { ttlSeconds: 60, lock: true });
    await new Promise((done) => setTimeout(done, 20));
    release();

    await expect(first).resolves.toBe('paper');
    await expect(second).resolves.toBe('paper');
    expect(slow).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect([...store.data.keys()].some((stored) => stored.includes('lock:'))).toBe(false);
  });

  it('falls back to the loader on Redis failure, opens the circuit, and recovers', async () => {
    let clock = 0;
    const store = new FakeCacheStore();
    const { cache } = fakeCacheService(store, {
      failureThreshold: 2,
      openMs: 1_000,
      now: () => clock,
    });
    const key = CacheKeys.examConfig(EXAM, 9);
    const loader = vi.fn(() => Promise.resolve('from-postgres'));
    store.failing = true;

    for (let i = 0; i < 5; i += 1) {
      await expect(cache.getOrSet(key, loader, 60)).resolves.toBe('from-postgres');
    }
    expect(loader).toHaveBeenCalledTimes(5);
    expect(cache.breakerState).toBe('OPEN');
    // Two failed commands opened the circuit; later requests skipped Redis entirely.
    const callsWhileOpen = store.calls;
    await cache.get(key);
    expect(store.calls).toBe(callsWhileOpen);
    expect(cache.statsSnapshot().categories.exam_config.bypassed).toBeGreaterThan(0);

    store.failing = false;
    clock += 1_001;
    await expect(cache.getOrSet(key, loader, 60)).resolves.toBe('from-postgres');
    expect(cache.breakerState).toBe('CLOSED');
    loader.mockClear();
    await expect(cache.getOrSet(key, loader, 60)).resolves.toBe('from-postgres');
    expect(loader).not.toHaveBeenCalled();
  });

  it('reports a failed invalidation without throwing', async () => {
    const { cache, store } = fakeCacheService();
    await cache.set(CacheKeys.leaderboardSummary(EXAM), { participants: 3 }, 60);
    store.failing = true;
    await expect(cache.deleteByPattern(CacheKeys.leaderboardPattern(EXAM))).resolves.toBe(false);
    expect(cache.statsSnapshot().categories.leaderboard.invalidationFailures).toBe(1);
    store.failing = false;
    await expect(cache.deleteByPattern(CacheKeys.leaderboardPattern(EXAM))).resolves.toBe(true);
    expect(store.data.size).toBe(0);
  });

  it('deletes by pattern only inside the namespace and tenant given', async () => {
    const { cache, store } = fakeCacheService();
    const other = '33333333-3333-4333-8333-333333333333';
    await cache.set(CacheKeys.dashboard('portal-admin', ORG, null, 'students', {}), 1, 60);
    await cache.set(CacheKeys.dashboard('school-admin', ORG, EXAM, 'payments', {}), 2, 60);
    await cache.set(CacheKeys.dashboard('portal-admin', other, null, 'students', {}), 3, 60);
    await cache.deleteByPattern(CacheKeys.dashboardOrganizationPattern(ORG));
    expect([...store.data.keys()]).toEqual([
      `test:${CacheKeys.dashboard('portal-admin', other, null, 'students', {})}`,
    ]);
    await expect(cache.deleteByPattern('*')).rejects.toThrow('unsafe');
  });

  it('drops an unreadable entry and treats it as a miss', async () => {
    const { cache, store } = fakeCacheService();
    const key = CacheKeys.examConfig(EXAM, 4);
    store.data.set(`test:${key}`, { value: '{not json', expiresAt: Date.now() + 60_000 });
    await expect(cache.getOrSet(key, () => Promise.resolve('fresh'), 60)).resolves.toBe('fresh');
    await expect(cache.get(key)).resolves.toBe('fresh');
  });

  it('applies TTL jitter only downwards', async () => {
    const store = new FakeCacheStore();
    const cache = new CacheService({
      store,
      keyPrefix: 'test:',
      breaker: { failureThreshold: 3, openMs: 1_000 },
      ttlJitterPercent: 10,
      logger: pino({ level: 'silent' }),
      metrics: new NoopMetricsRecorder(),
      random: () => 1,
    });
    await cache.set(CacheKeys.leaderboardSummary(EXAM), 1, 100);
    const ttl = store.ttlOf(`test:${CacheKeys.leaderboardSummary(EXAM)}`) ?? 0;
    expect(ttl).toBeLessThanOrEqual(90_000);
    expect(ttl).toBeGreaterThan(89_000);
  });

  it('works as a pass-through when the cache is disabled', async () => {
    const cache = new CacheService({
      store: new DisabledCacheStore(),
      keyPrefix: 'test:',
      breaker: { failureThreshold: 3, openMs: 1_000 },
      ttlJitterPercent: 0,
      logger: pino({ level: 'silent' }),
      metrics: new NoopMetricsRecorder(),
    });
    const loader = vi.fn(() => Promise.resolve(1));
    await cache.getOrSet(CacheKeys.examConfig(EXAM, 1), loader, 60);
    await cache.getOrSet(CacheKeys.examConfig(EXAM, 1), loader, 60);
    expect(loader).toHaveBeenCalledTimes(2);
    await expect(cache.healthCheck()).resolves.toEqual({ status: 'disabled', latencyMs: null });
    expect(cache.statsSnapshot().categories.exam_config.errors).toBe(0);
  });

  it('measures health with latency and reports an outage as unhealthy', async () => {
    const { cache, store } = fakeCacheService();
    const healthy = await cache.healthCheck();
    expect(healthy.status).toBe('healthy');
    expect(healthy.latencyMs).toBeGreaterThanOrEqual(0);
    store.failing = true;
    await expect(cache.healthCheck()).resolves.toEqual({ status: 'unhealthy', latencyMs: null });
  });

  it('computes the hit ratio as hits / (hits + misses)', () => {
    expect(hitRatioPercent({ hits: 98_500, misses: 1_500 })).toBe(98.5);
    expect(hitRatioPercent({ hits: 0, misses: 0 })).toBeNull();
  });
});

describe('CircuitBreaker', () => {
  it('admits a single trial call when half-open', () => {
    let clock = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 1, openMs: 100, now: () => clock });
    breaker.failure();
    expect(breaker.allow()).toBe(false);
    clock = 100;
    expect(breaker.allow()).toBe(true);
    expect(breaker.state).toBe('HALF_OPEN');
    expect(breaker.allow()).toBe(false);
    breaker.failure();
    expect(breaker.state).toBe('OPEN');
    clock = 250;
    expect(breaker.allow()).toBe(true);
    breaker.success();
    expect(breaker.state).toBe('CLOSED');
  });
});
