import type { Principal } from '../security/principal.js';
import { requireTenant } from '../security/tenant.js';

import { CacheKeys, type DashboardScope } from './cache-keys.js';
import type { CacheService } from './cache-service.js';

/**
 * Cache-aside for one dashboard widget (docs/caching.md "Dashboard aggregates").
 *
 * The key is built from the session's organization (and school) plus the widget and a hash of
 * its filters, never from client-supplied tenant ids, so one tenant can never read another's
 * entry. The guard and the service's own validation run before the cache is consulted (on a
 * miss the service validates filters; errors are never cached). Entries live
 * CACHE_TTL_DASHBOARD_SECONDS and are dropped when results are published or ranked.
 */
export class DashboardCache {
  constructor(
    private readonly cache: CacheService,
    private readonly scope: DashboardScope,
    private readonly ttlSeconds: number,
  ) {}

  widget<T>(principal: Principal, widget: string, filters: unknown, load: () => Promise<T>) {
    const tenant = requireTenant(principal);
    return this.cache.getOrSet(
      CacheKeys.dashboard(
        this.scope,
        tenant.organizationId,
        tenant.schoolId ?? null,
        widget,
        filters,
      ),
      load,
      // Several admins of one organization open the dashboard at once on exam day.
      { ttlSeconds: this.ttlSeconds, lock: true },
    );
  }
}
