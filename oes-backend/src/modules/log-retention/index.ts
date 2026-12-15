import type { AppModule } from '../module.types.js';

import { LogRetentionService } from './log-retention.service.js';

/**
 * Retention of housekeeping tables (docs/log-retention.md). No routes: the module only offers
 * its sweep job, which is absent unless `RETENTION_ENABLED=true` and is a dry run (count only)
 * until `RETENTION_DRY_RUN=false`.
 */
export const logRetentionModule: AppModule = {
  name: 'log-retention',
  prefix: '/admin/log-retention',
  routes: () => undefined,
  jobs: (deps) => {
    const { retention } = deps.config;
    if (!retention.enabled) return [];
    const service = new LogRetentionService({
      db: deps.db,
      logger: deps.logger.child({ component: 'log-retention' }),
      audit: deps.audit,
      settings: retention,
    });
    let nextAt = 0;
    return [
      {
        name: 'log-retention',
        runOnce: async () => {
          if (Date.now() < nextAt) return false;
          nextAt = Date.now() + retention.intervalHours * 3_600_000;
          await service.sweep();
          return false;
        },
      },
    ];
  },
};

export { LogRetentionService } from './log-retention.service.js';
