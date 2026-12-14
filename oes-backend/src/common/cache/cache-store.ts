/**
 * The raw key-value store behind the CacheService. Keys arrive fully prefixed, values are
 * strings, TTLs are milliseconds. Implementations throw on connection or command failure; the
 * CacheService turns failures into misses, metrics and circuit-breaker state. Business modules
 * never see this interface.
 */
/** Totals read from Redis INFO (summed over the primaries of a cluster). */
export interface RedisServerStats {
  readonly connectedClients: number;
  readonly usedMemoryBytes: number;
  readonly evictedKeys: number;
  readonly expiredKeys: number;
}

export interface CacheStore {
  /** False for the disabled store: the service then skips the cache without counting errors. */
  readonly enabled: boolean;
  get(key: string): Promise<string | null>;
  mget(keys: readonly string[]): Promise<(string | null)[]>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  /** Pipelined SET ... PX for many keys; resolves the number written successfully. */
  setMany(entries: readonly { key: string; value: string; ttlMs: number }[]): Promise<number>;
  /** SET NX PX: true when the key was created (used for locks). */
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  del(keys: readonly string[]): Promise<number>;
  /** Deletes the key only while it still holds `value` (releases a lock only its owner holds). */
  delIfEquals(key: string, value: string): Promise<boolean>;
  /** How many of the keys exist. */
  exists(keys: readonly string[]): Promise<number>;
  /** SCAN + UNLINK of every key matching a (prefixed) glob pattern; resolves the count. */
  deleteMatching(pattern: string): Promise<number>;
  /** PING round trip. */
  ping(): Promise<void>;
  /** `used_memory` from INFO memory, or null when unknown. */
  usedMemoryBytes(): Promise<number | null>;
  /** Redis INFO figures for the metrics endpoint (clients, memory, evictions, expirations). Optional. */
  serverStats?(): Promise<RedisServerStats | null>;
  /** Opens the connection (non-fatal at startup: the service works without the cache). */
  connect(): Promise<void>;
  close(): Promise<void>;
}

/** Cache turned off (no REDIS_URL): every read is a miss and every write is a no-op. */
export class DisabledCacheStore implements CacheStore {
  readonly enabled = false;
  get(): Promise<string | null> {
    return Promise.resolve(null);
  }
  mget(keys: readonly string[]): Promise<(string | null)[]> {
    return Promise.resolve(keys.map(() => null));
  }
  set(): Promise<void> {
    return Promise.resolve();
  }
  setMany(): Promise<number> {
    return Promise.resolve(0);
  }
  setIfAbsent(): Promise<boolean> {
    return Promise.resolve(true);
  }
  del(): Promise<number> {
    return Promise.resolve(0);
  }
  delIfEquals(): Promise<boolean> {
    return Promise.resolve(false);
  }
  exists(): Promise<number> {
    return Promise.resolve(0);
  }
  deleteMatching(): Promise<number> {
    return Promise.resolve(0);
  }
  ping(): Promise<void> {
    return Promise.resolve();
  }
  usedMemoryBytes(): Promise<number | null> {
    return Promise.resolve(null);
  }
  connect(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}
