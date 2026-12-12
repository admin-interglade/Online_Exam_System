import { pino } from 'pino';

import { CacheService } from '../../src/common/cache/cache-service.js';
import type { CacheStore } from '../../src/common/cache/cache-store.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';

/**
 * TEST ONLY: an in-memory stand-in for Redis with a switch to simulate an outage. Production
 * never uses in-memory caching for shared data (docs/caching.md).
 */
export class FakeCacheStore implements CacheStore {
  readonly enabled = true;
  readonly data = new Map<string, { value: string; expiresAt: number }>();
  /** When true every command throws, like a Redis outage. */
  failing = false;
  calls = 0;
  now = () => Date.now();

  private check(): void {
    this.calls += 1;
    if (this.failing) throw new Error('simulated redis outage');
  }

  private live(key: string): string | null {
    const entry = this.data.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.data.delete(key);
      return null;
    }
    return entry.value;
  }

  ttlOf(key: string): number | null {
    const entry = this.data.get(key);
    return entry ? entry.expiresAt - this.now() : null;
  }

  get(key: string): Promise<string | null> {
    this.check();
    return Promise.resolve(this.live(key));
  }
  mget(keys: readonly string[]): Promise<(string | null)[]> {
    this.check();
    return Promise.resolve(keys.map((key) => this.live(key)));
  }
  set(key: string, value: string, ttlMs: number): Promise<void> {
    this.check();
    this.data.set(key, { value, expiresAt: this.now() + ttlMs });
    return Promise.resolve();
  }
  setMany(entries: readonly { key: string; value: string; ttlMs: number }[]): Promise<number> {
    this.check();
    for (const entry of entries) {
      this.data.set(entry.key, { value: entry.value, expiresAt: this.now() + entry.ttlMs });
    }
    return Promise.resolve(entries.length);
  }
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    this.check();
    if (this.live(key) !== null) return Promise.resolve(false);
    this.data.set(key, { value, expiresAt: this.now() + ttlMs });
    return Promise.resolve(true);
  }
  del(keys: readonly string[]): Promise<number> {
    this.check();
    let count = 0;
    for (const key of keys) if (this.data.delete(key)) count += 1;
    return Promise.resolve(count);
  }
  delIfEquals(key: string, value: string): Promise<boolean> {
    this.check();
    if (this.live(key) !== value) return Promise.resolve(false);
    this.data.delete(key);
    return Promise.resolve(true);
  }
  exists(keys: readonly string[]): Promise<number> {
    this.check();
    return Promise.resolve(keys.filter((key) => this.live(key) !== null).length);
  }
  deleteMatching(pattern: string): Promise<number> {
    this.check();
    const regex = new RegExp(
      `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`,
    );
    let count = 0;
    for (const key of [...this.data.keys()]) {
      if (regex.test(key)) {
        this.data.delete(key);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
  ping(): Promise<void> {
    this.check();
    return Promise.resolve();
  }
  usedMemoryBytes(): Promise<number | null> {
    this.check();
    let total = 0;
    for (const [key, entry] of this.data) total += key.length + entry.value.length;
    return Promise.resolve(total);
  }
  connect(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export function fakeCacheService(
  store = new FakeCacheStore(),
  options: { failureThreshold?: number; openMs?: number; now?: () => number } = {},
): { cache: CacheService; store: FakeCacheStore } {
  const cache = new CacheService({
    store,
    keyPrefix: 'test:',
    breaker: {
      failureThreshold: options.failureThreshold ?? 3,
      openMs: options.openMs ?? 1_000,
    },
    ttlJitterPercent: 0,
    logger: pino({ level: 'silent' }),
    metrics: new NoopMetricsRecorder(),
    ...(options.now ? { now: options.now } : {}),
  });
  return { cache, store };
}
