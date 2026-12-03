import type { TenantRef } from '../../common/security/tenant.js';
import type { DbExecutor } from '../../database/transaction.js';

import type {
  NewSystemSettingRow,
  SettingScope,
  SystemSettingRow,
  SystemSettingUpdate,
} from './system-settings.tables.js';

/** Upper bound on a settings listing, so a misconfiguration never returns an unbounded list. */
export const MAX_SETTINGS_LISTED = 1000;

/**
 * Data access for system settings. Reads return the settings that apply to a tenant: GLOBAL
 * rows, the organization's rows and its schools' rows (only one school for a school-scoped
 * tenant). Rows of other organizations are never returned.
 */
export class SystemSettingsRepository {
  constructor(private readonly db: DbExecutor) {}

  private visibleTo(tenant: TenantRef) {
    return this.db
      .selectFrom('system_settings')
      .where((eb) =>
        eb.or([
          eb('scope', '=', 'GLOBAL'),
          eb.and([
            eb('scope', '=', 'ORGANIZATION'),
            eb('organization_id', '=', tenant.organizationId),
          ]),
          eb.and([
            eb('scope', '=', 'SCHOOL'),
            eb('organization_id', '=', tenant.organizationId),
            ...(tenant.schoolId != null ? [eb('school_id', '=', tenant.schoolId)] : []),
          ]),
        ]),
      );
  }

  list(tenant: TenantRef, filter: { scope?: SettingScope; key?: string }) {
    let query = this.visibleTo(tenant).selectAll();
    if (filter.scope) query = query.where('scope', '=', filter.scope);
    if (filter.key) query = query.where('key', '=', filter.key);
    return query.orderBy('key').orderBy('scope').orderBy('id').limit(MAX_SETTINGS_LISTED).execute();
  }

  findById(tenant: TenantRef, id: string): Promise<SystemSettingRow | undefined> {
    return this.visibleTo(tenant).selectAll().where('id', '=', id).executeTakeFirst();
  }

  /** Every row for `key` that applies to the tenant (the caller picks the most specific). */
  findApplicable(tenant: TenantRef, key: string) {
    return this.db
      .selectFrom('system_settings')
      .select(['scope', 'value'])
      .where('key', '=', key)
      .where((eb) =>
        eb.or([
          eb('scope', '=', 'GLOBAL'),
          eb.and([
            eb('scope', '=', 'ORGANIZATION'),
            eb('organization_id', '=', tenant.organizationId),
          ]),
          ...(tenant.schoolId != null
            ? [
                eb.and([
                  eb('scope', '=', 'SCHOOL'),
                  eb('organization_id', '=', tenant.organizationId),
                  eb('school_id', '=', tenant.schoolId),
                ]),
              ]
            : []),
        ]),
      )
      .execute();
  }

  create(values: NewSystemSettingRow): Promise<SystemSettingRow> {
    return this.db
      .insertInto('system_settings')
      .values(values)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  update(id: string, values: SystemSettingUpdate): Promise<SystemSettingRow> {
    return this.db
      .updateTable('system_settings')
      .set(values)
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  async delete(id: string): Promise<void> {
    await this.db.deleteFrom('system_settings').where('id', '=', id).execute();
  }
}
