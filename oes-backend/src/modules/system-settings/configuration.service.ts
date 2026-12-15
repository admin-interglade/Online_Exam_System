import { randomUUID } from 'node:crypto';

import { type Kysely, sql } from 'kysely';

import { CacheKeys, type CacheService } from '../../common/cache/index.js';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import type {
  ConfigurationSettingDto,
  HistoryQuery,
  UpdateConfigurationBody,
} from './configuration.schemas.js';
import {
  checkRules,
  checkValue,
  SETTING_KEYS,
  settingCatalog,
  type SettingCategory,
  type SettingDefinition,
  type SettingValue,
} from './setting-catalog.js';

const CATEGORY_LABELS: Readonly<Record<SettingCategory, string>> = {
  REGISTRATION: 'Registration',
  PRACTICE: 'Practice',
  QUESTIONS: 'Question bank',
  AUTHENTICATION: 'Authentication',
  REATTEMPT: 'Re-attempt rules',
  PROCTORING: 'Proctoring',
  NOTIFICATIONS: 'Notifications',
  MAINTENANCE: 'Maintenance',
};

interface StoredRow {
  key: string;
  value: unknown;
  updated_at: Date;
  updated_by: string | null;
  updated_by_name: string | null;
}

type Problem = { key: string; issue: string };

/**
 * Centralized configuration for Portal and Organization Admins (ADR 0011). Settings are
 * organization-wide (ORGANIZATION scope in `system_settings`); there are no school, exam or
 * template overrides. Updates are validated as a whole, applied in one transaction (or not at
 * all), recorded in `setting_changes`, and read by the rest of the application on every use, so
 * every instance sees them at once without a cache to invalidate.
 */
export class ConfigurationService {
  private readonly catalog: readonly SettingDefinition[];
  private readonly byKey: ReadonlyMap<string, SettingDefinition>;

  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly audit: Auditor;
      readonly config: Pick<AppConfig, 'auth'>;
      readonly cache?: CacheService;
    },
  ) {
    this.catalog = settingCatalog(deps.config);
    this.byKey = new Map(this.catalog.map((definition) => [definition.key, definition]));
  }

  /** True for keys this service manages (the raw settings API must not write them). */
  manages(key: string): boolean {
    return this.byKey.has(key);
  }

  async get(principal: Principal) {
    return this.load(this.deps.db, this.organizationOf(principal));
  }

  /** Checks a change without saving it. */
  async validate(principal: Principal, body: UpdateConfigurationBody) {
    const organizationId = this.organizationOf(principal);
    const stored = await this.stored(this.deps.db, organizationId);
    const { problems, changes } = this.evaluate(stored, body);
    return {
      valid: problems.length === 0,
      errors: problems,
      sensitiveKeys: changes
        .filter((change) => change.definition.sensitive)
        .map((change) => change.key),
    };
  }

  /** Applies all changes in one transaction, or none. Records the outcome either way. */
  async update(principal: Principal, body: UpdateConfigurationBody) {
    const organizationId = this.organizationOf(principal);
    const changeSetId = randomUUID();

    const result = await withTransaction(this.deps.db, async (trx) => {
      // One configuration change at a time per organization.
      await sql`select pg_advisory_xact_lock(hashtext(${`configuration:${organizationId}`}))`.execute(
        trx,
      );
      const stored = await this.stored(trx, organizationId);
      const { problems, changes } = this.evaluate(stored, body);
      const sensitive = changes.filter((change) => change.definition.sensitive);
      if (problems.length === 0 && sensitive.length > 0 && !body.acknowledgeSensitive) {
        problems.push(
          ...sensitive.map((change) => ({
            key: change.key,
            issue: 'This is a sensitive setting. Confirm the change to apply it.',
          })),
        );
      }
      if (problems.length > 0) return { kind: 'rejected' as const, problems };
      const now = new Date();
      for (const change of changes) {
        if (change.next === null) {
          await trx
            .deleteFrom('system_settings')
            .where('scope', '=', 'ORGANIZATION')
            .where('organization_id', '=', organizationId)
            .where('key', '=', change.key)
            .execute();
        } else if (stored.has(change.key)) {
          await trx
            .updateTable('system_settings')
            .set({ value: JSON.stringify(change.next), updated_by: principal.userId })
            .where('scope', '=', 'ORGANIZATION')
            .where('organization_id', '=', organizationId)
            .where('key', '=', change.key)
            .execute();
        } else {
          await trx
            .insertInto('system_settings')
            .values({
              scope: 'ORGANIZATION',
              organization_id: organizationId,
              school_id: null,
              key: change.key,
              value: JSON.stringify(change.next),
              description: change.definition.label,
              created_by: principal.userId,
              updated_by: principal.userId,
            })
            .execute();
        }
        await this.recordChange(trx, {
          organizationId,
          changeSetId,
          key: change.key,
          previous: change.previousStored,
          next: change.next,
          outcome: 'SUCCESS',
          reason: null,
          by: principal.userId,
          at: now,
        });
      }
      return {
        kind: 'applied' as const,
        updatedCount: changes.length,
        updatedAt: changes.length > 0 ? now : null,
      };
    });

    if (result.kind === 'applied' && result.updatedCount > 0 && this.deps.cache) {
      // After commit only; a failed invalidation is logged by the cache and bounded by its TTL.
      await this.deps.cache.deleteByPattern(CacheKeys.tenantSettingsPattern(organizationId));
    }

    if (result.kind === 'rejected') {
      const { problems } = result;
      const attempted = new Map(body.settings.map((item) => [item.key, item.value]));
      const now = new Date();
      const stored = await this.stored(this.deps.db, organizationId);
      for (const problem of problems) {
        if (!this.byKey.has(problem.key)) continue;
        await this.recordChange(this.deps.db, {
          organizationId,
          changeSetId,
          key: problem.key,
          previous: stored.get(problem.key)?.value ?? null,
          next: attempted.get(problem.key) ?? null,
          outcome: 'FAILURE',
          reason: problem.issue.slice(0, 500),
          by: principal.userId,
          at: now,
        });
      }
      await this.deps.audit.record({
        action: 'system-settings.configuration.update-rejected',
        outcome: 'failure',
        resource: { type: 'configuration', id: organizationId },
        metadata: { changeSetId, keys: problems.map((problem) => problem.key) },
      });
      throw AppError.validation(
        problems.map((problem): ErrorDetail => ({
          field: `body.settings.${problem.key}`,
          issue: problem.issue,
        })),
        'Configuration validation failed.',
      );
    }

    const applied = result;
    if (applied.updatedCount > 0) {
      await this.deps.audit.record({
        action: 'system-settings.configuration.updated',
        outcome: 'success',
        resource: { type: 'configuration', id: organizationId },
        metadata: {
          changeSetId,
          keys: body.settings.map((item) => item.key),
          updatedCount: applied.updatedCount,
        },
      });
    }
    return {
      changeSetId: applied.updatedCount > 0 ? changeSetId : null,
      updatedCount: applied.updatedCount,
      updatedAt: applied.updatedAt?.toISOString() ?? null,
      configuration: await this.load(this.deps.db, organizationId),
    };
  }

  async history(principal: Principal, query: HistoryQuery) {
    const organizationId = this.organizationOf(principal);
    const { limit, offset } = toLimitOffset(query);
    const conditions = [sql`c.organization_id = ${organizationId}`];
    if (query.key) conditions.push(sql`c.setting_key = ${query.key}`);
    if (query.administratorId) conditions.push(sql`c.changed_by = ${query.administratorId}`);
    if (query.outcome) conditions.push(sql`c.outcome = ${query.outcome}`);
    // Dates are calendar days in India time, inclusive.
    if (query.from)
      conditions.push(sql`c.changed_at >= (${query.from}::date at time zone 'Asia/Kolkata')`);
    if (query.to) {
      conditions.push(sql`c.changed_at < ((${query.to}::date + 1) at time zone 'Asia/Kolkata')`);
    }
    const where = sql.join(conditions, sql` and `);
    const { rows } = await sql<{
      id: string;
      change_set_id: string;
      setting_key: string;
      previous_value: SettingValue | null;
      new_value: SettingValue | null;
      outcome: 'SUCCESS' | 'FAILURE';
      failure_reason: string | null;
      changed_by: string | null;
      changed_by_name: string | null;
      changed_at: Date;
    }>`
      select c.id, c.change_set_id, c.setting_key, c.previous_value, c.new_value, c.outcome,
        c.failure_reason, c.changed_by, u.display_name as changed_by_name, c.changed_at
      from setting_changes c left join users u on u.id = c.changed_by
      where ${where}
      order by c.changed_at desc, c.setting_key
      limit ${limit} offset ${offset}
    `.execute(this.deps.db);
    const { rows: totals } = await sql<{ total: string }>`
      select count(*) as total from setting_changes c where ${where}
    `.execute(this.deps.db);
    const { rows: admins } = await sql<{ id: string; name: string | null }>`
      select distinct c.changed_by as id, u.display_name as name
      from setting_changes c join users u on u.id = c.changed_by
      where c.organization_id = ${organizationId}
      order by name
    `.execute(this.deps.db);

    return {
      items: rows.map((row) => {
        const definition = this.byKey.get(row.setting_key);
        const restricted = definition?.restricted ?? false;
        return {
          id: row.id,
          changeSetId: row.change_set_id,
          key: row.setting_key,
          label: definition?.label ?? row.setting_key,
          previousValue: restricted ? null : row.previous_value,
          newValue: restricted ? null : row.new_value,
          restricted,
          outcome: row.outcome,
          failureReason: row.failure_reason,
          administrator: { id: row.changed_by, name: row.changed_by_name },
          changedAt: row.changed_at.toISOString(),
        };
      }),
      page: buildPageMeta(query, Number(totals[0]?.total ?? 0)),
      administrators: admins,
    };
  }

  /** Public: the banner of the public site's organization, or `enabled: false`. */
  async banner(organizationId: string | null) {
    if (!organizationId) return { enabled: false, message: null };
    const stored = await this.stored(this.deps.db, organizationId);
    const value = (key: string) => this.effective(key, stored.get(key)?.value);
    const message = String(value(SETTING_KEYS.bannerMessage));
    const enabled = value(SETTING_KEYS.bannerEnabled) === true && message !== '';
    return { enabled, message: enabled ? message : null };
  }

  // --- helpers --------------------------------------------------------------------------------

  /** Validates each change, then the rules between settings on the resulting values. */
  private evaluate(stored: ReadonlyMap<string, StoredRow>, body: UpdateConfigurationBody) {
    const problems: Problem[] = [];
    const changes: {
      key: string;
      definition: SettingDefinition;
      previousStored: SettingValue | null;
      next: SettingValue | null;
    }[] = [];
    const effective = new Map<string, SettingValue>(
      this.catalog.map((definition) => [
        definition.key,
        this.effective(definition.key, stored.get(definition.key)?.value),
      ]),
    );

    for (const item of body.settings) {
      const definition = this.byKey.get(item.key);
      if (!definition) {
        problems.push({ key: item.key, issue: 'Unknown setting.' });
        continue;
      }
      if (!definition.editable) {
        problems.push({
          key: item.key,
          issue: definition.lockedReason ?? 'This setting cannot be changed.',
        });
        continue;
      }
      const previousStored = (stored.get(item.key)?.value ?? null) as SettingValue | null;
      if (item.value === null) {
        if (previousStored !== null) {
          changes.push({ key: item.key, definition, previousStored, next: null });
          effective.set(item.key, definition.defaultValue);
        }
        continue;
      }
      const checked = checkValue(definition, item.value);
      if (!checked.ok) {
        problems.push({ key: item.key, issue: checked.issue });
        continue;
      }
      // Already the value in effect (saved or default): nothing to change.
      if (checked.value === effective.get(item.key)) continue;
      changes.push({ key: item.key, definition, previousStored, next: checked.value });
      effective.set(item.key, checked.value);
    }
    if (problems.length === 0) {
      const changed = new Set(changes.map((change) => change.key));
      for (const violation of checkRules(effective, changed)) {
        for (const key of violation.keys) problems.push({ key, issue: violation.issue });
      }
    }
    return { problems, changes };
  }

  private effective(key: string, stored: unknown): SettingValue {
    const definition = this.byKey.get(key);
    if (!definition) throw new Error(`unknown setting ${key}`);
    if (stored === undefined || stored === null) return definition.defaultValue;
    // A stored value that no longer fits (e.g. bounds changed) falls back to the default.
    const checked = checkValue(definition, stored);
    return checked.ok ? checked.value : definition.defaultValue;
  }

  private async load(db: DbExecutor, organizationId: string) {
    const stored = await this.stored(db, organizationId);
    const settings: ConfigurationSettingDto[] = this.catalog.map((definition) => {
      const row = stored.get(definition.key);
      const value = this.effective(definition.key, row?.value);
      return {
        key: definition.key,
        category: definition.category,
        label: definition.label,
        description: definition.description,
        dataType: definition.dataType,
        value,
        isDefault: row === undefined,
        defaultValue: definition.defaultValue,
        min: definition.min ?? null,
        max: definition.max ?? null,
        unit: definition.unit ?? null,
        options: definition.options ? [...definition.options] : null,
        maxLength: definition.maxLength ?? null,
        sensitive: definition.sensitive,
        restricted: definition.restricted,
        editable: definition.editable,
        lockedReason: definition.lockedReason ?? null,
        inEffect: definition.inEffect,
        effectNote: definition.effectNote ?? null,
        updatedAt: row?.updated_at.toISOString() ?? null,
        updatedBy: row ? { id: row.updated_by, name: row.updated_by_name } : null,
      };
    });
    return {
      categories: Object.entries(CATEGORY_LABELS).map(([category, label]) => ({
        category: category as SettingCategory,
        label,
      })),
      settings,
    };
  }

  private async stored(db: DbExecutor, organizationId: string): Promise<Map<string, StoredRow>> {
    const rows = await db
      .selectFrom('system_settings')
      .leftJoin('users', 'users.id', 'system_settings.updated_by')
      .select([
        'system_settings.key',
        'system_settings.value',
        'system_settings.updated_at',
        'system_settings.updated_by',
        'users.display_name as updated_by_name',
      ])
      .where('system_settings.scope', '=', 'ORGANIZATION')
      .where('system_settings.organization_id', '=', organizationId)
      .where('system_settings.key', 'in', [...this.byKey.keys()])
      .execute();
    return new Map(rows.map((row) => [row.key, row]));
  }

  private async recordChange(
    db: DbExecutor,
    values: {
      organizationId: string;
      changeSetId: string;
      key: string;
      previous: unknown;
      next: unknown;
      outcome: 'SUCCESS' | 'FAILURE';
      reason: string | null;
      by: string;
      at: Date;
    },
  ): Promise<void> {
    await sql`
      insert into setting_changes (organization_id, change_set_id, setting_key, previous_value,
        new_value, outcome, failure_reason, changed_by, changed_at)
      values (${values.organizationId}, ${values.changeSetId}, ${values.key},
        ${values.previous === null || values.previous === undefined ? null : JSON.stringify(values.previous)}::jsonb,
        ${values.next === null || values.next === undefined ? null : JSON.stringify(values.next)}::jsonb,
        ${values.outcome}, ${values.reason}, ${values.by}, ${values.at})
    `.execute(db);
  }

  /** Configuration is organization-level: school-scoped principals are refused. */
  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId != null) throw AppError.forbidden(undefined, 'school-scoped-principal');
    return tenant.organizationId;
  }
}
