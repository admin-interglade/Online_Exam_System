import { Cluster, Redis, type RedisOptions } from 'ioredis';
import type { Logger } from 'pino';

import type { CacheStore, RedisServerStats } from './cache-store.js';

export interface RedisCacheStoreOptions {
  /** redis:// or rediss:// (TLS). Credentials in the URL; never logged. */
  readonly url: string;
  readonly cluster: boolean;
  readonly connectTimeoutMs: number;
  readonly commandTimeoutMs: number;
  readonly logger: Logger;
}

/** Releases a lock only while it still holds the caller's token. */
const DELETE_IF_EQUALS = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

const SCAN_COUNT = 500;
const UNLINK_BATCH = 500;

/**
 * Bounded reconnect backoff: 100 ms doubling to 5 s, with jitter, forever. Requests do not wait
 * for it: the offline queue is off, so a command during an outage fails at once and the circuit
 * breaker routes reads to PostgreSQL until Redis is back.
 */
function reconnectDelay(attempt: number): number {
  const base = Math.min(5_000, 100 * 2 ** Math.min(attempt, 6));
  return Math.round(base / 2 + Math.random() * (base / 2));
}

function baseOptions(options: RedisCacheStoreOptions): RedisOptions {
  return {
    connectTimeout: options.connectTimeoutMs,
    commandTimeout: options.commandTimeoutMs,
    // One immediate retry at most; the breaker owns the rest of the failure policy.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: reconnectDelay,
    // A failover promotes a replica; reconnect so writes reach the new primary.
    reconnectOnError: (error) => error.message.startsWith('READONLY'),
  };
}

function clusterSeed(url: string): {
  host: string;
  port: number;
  username?: string;
  password?: string;
  tls: boolean;
} {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    tls: parsed.protocol === 'rediss:',
  };
}

/** The production store: one ioredis client (standalone or cluster) per process. */
export class RedisCacheStore implements CacheStore {
  readonly enabled = true;
  private readonly client: Redis | Cluster;
  private lastErrorLogAt = 0;

  constructor(private readonly options: RedisCacheStoreOptions) {
    const log = options.logger;
    if (options.cluster) {
      const seed = clusterSeed(options.url);
      const shared = baseOptions(options);
      this.client = new Cluster([{ host: seed.host, port: seed.port }], {
        enableOfflineQueue: false,
        lazyConnect: true,
        clusterRetryStrategy: reconnectDelay,
        // ElastiCache TLS certificates name the configuration endpoint, not node IPs.
        dnsLookup: (address, callback) => {
          callback(null, address);
        },
        redisOptions: {
          connectTimeout: shared.connectTimeout,
          commandTimeout: shared.commandTimeout,
          maxRetriesPerRequest: shared.maxRetriesPerRequest,
          ...(seed.username ? { username: seed.username } : {}),
          ...(seed.password ? { password: seed.password } : {}),
          ...(seed.tls ? { tls: { servername: seed.host } } : {}),
        },
      });
    } else {
      this.client = new Redis(options.url, baseOptions(options));
    }

    // Without a listener an 'error' event would crash the process. Log at most every 30 s so an
    // outage cannot flood the logs; the message never includes the URL or credentials.
    this.client.on('error', (error: Error) => {
      const now = Date.now();
      if (now - this.lastErrorLogAt < 30_000) return;
      this.lastErrorLogAt = now;
      log.warn({ errorName: error.name, errorMessage: error.message }, 'redis connection error');
    });
    this.client.on('ready', () => {
      log.info('redis connection ready');
    });
  }

  async connect(): Promise<void> {
    try {
      await this.client.connect();
    } catch (error: unknown) {
      // Startup continues: the CacheService falls back to PostgreSQL and ioredis keeps retrying.
      this.options.logger.warn(
        { errorMessage: error instanceof Error ? error.message : String(error) },
        'redis unavailable at startup; continuing without cache until it connects',
      );
    }
  }

  get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async mget(keys: readonly string[]): Promise<(string | null)[]> {
    if (keys.length === 0) return [];
    if (this.client instanceof Cluster) {
      // Keys of one MGET must share a slot in cluster mode: read them one by one, pipelined.
      const pipeline = this.client.pipeline();
      for (const key of keys) pipeline.get(key);
      const results = (await pipeline.exec()) ?? [];
      return results.map(([error, value]) => (error ? null : (value as string | null)));
    }
    return this.client.mget(...keys);
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.client.set(key, value, 'PX', ttlMs);
  }

  async setMany(
    entries: readonly { key: string; value: string; ttlMs: number }[],
  ): Promise<number> {
    if (entries.length === 0) return 0;
    const pipeline = this.client.pipeline();
    for (const entry of entries) pipeline.set(entry.key, entry.value, 'PX', entry.ttlMs);
    const results = (await pipeline.exec()) ?? [];
    return results.filter(([error]) => !error).length;
  }

  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    return (await this.client.set(key, value, 'PX', ttlMs, 'NX')) === 'OK';
  }

  async del(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    if (this.client instanceof Cluster) {
      const pipeline = this.client.pipeline();
      for (const key of keys) pipeline.unlink(key);
      const results = (await pipeline.exec()) ?? [];
      return results.reduce((sum, [error, count]) => sum + (error ? 0 : Number(count)), 0);
    }
    return this.client.unlink(...keys);
  }

  async delIfEquals(key: string, value: string): Promise<boolean> {
    return Number(await this.client.eval(DELETE_IF_EQUALS, 1, key, value)) === 1;
  }

  async exists(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    if (this.client instanceof Cluster) {
      const pipeline = this.client.pipeline();
      for (const key of keys) pipeline.exists(key);
      const results = (await pipeline.exec()) ?? [];
      return results.reduce((sum, [error, count]) => sum + (error ? 0 : Number(count)), 0);
    }
    return this.client.exists(...keys);
  }

  async deleteMatching(pattern: string): Promise<number> {
    const nodes = this.client instanceof Cluster ? this.client.nodes('master') : [this.client];
    let deleted = 0;
    for (const node of nodes) {
      let cursor = '0';
      do {
        const [next, keys] = await node.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT);
        cursor = next;
        for (let index = 0; index < keys.length; index += UNLINK_BATCH) {
          deleted += await node.unlink(...keys.slice(index, index + UNLINK_BATCH));
        }
      } while (cursor !== '0');
    }
    return deleted;
  }

  async ping(): Promise<void> {
    await this.client.ping();
  }

  async serverStats(): Promise<RedisServerStats | null> {
    const nodes = this.client instanceof Cluster ? this.client.nodes('master') : [this.client];
    const total = { connectedClients: 0, usedMemoryBytes: 0, evictedKeys: 0, expiredKeys: 0 };
    const read = (info: string, name: string): number => {
      const match = new RegExp(`^${name}:(\\d+)`, 'm').exec(info);
      return match?.[1] ? Number(match[1]) : 0;
    };
    for (const node of nodes) {
      const info = await node.info();
      total.connectedClients += read(info, 'connected_clients');
      total.usedMemoryBytes += read(info, 'used_memory');
      total.evictedKeys += read(info, 'evicted_keys');
      total.expiredKeys += read(info, 'expired_keys');
    }
    return total;
  }

  async usedMemoryBytes(): Promise<number | null> {
    const nodes = this.client instanceof Cluster ? this.client.nodes('master') : [this.client];
    let total = 0;
    for (const node of nodes) {
      const info = await node.info('memory');
      const match = /^used_memory:(\d+)/m.exec(info);
      if (!match?.[1]) return null;
      total += Number(match[1]);
    }
    return total;
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}
