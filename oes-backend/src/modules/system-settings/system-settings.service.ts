import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { ZodType } from 'zod';

import { CacheKeys, type CacheService } from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant, type TenantRef } from '../../common/security/tenant.js';
import { zodIssuesToDetails } from '../../common/validation/schemas.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { SchoolsService } from '../schools/index.js';

import { KNOWN_SETTINGS } from './known-settings.js';
import { MANAGED_SETTING_KEYS } from './setting-catalog.js';
import { SystemSettingsRepository } from './system-settings.repository.js';
import {
  type CreateSystemSettingBody,
  type ListSystemSettingsQuery,
  MAX_SETTING_VALUE_BYTES,
  type SystemSettingDto,
  type UpdateSystemSettingBody,
} from './system-settings.schemas.js';
import type { SettingScope, SystemSettingRow } from './system-settings.tables.js';

/** Keys of the configuration catalog change only through `/admin/settings` (validated, recorded). */
function refuseManaged(key: string): void {
  if (MANAGED_SETTING_KEYS.has(key)) {
    throw AppError.conflict(
      'This setting is managed on the System Settings screen (/admin/settings).',
    );
  }
}

/** Most specific first: a school value overrides the organization's, which overrides GLOBAL. */
const SCOPE_PRECEDENCE: readonly SettingScope[] = ['SCHOOL', 'ORGANIZATION', 'GLOBAL'];

/** Picks the most specific applicable value, or `undefined` when none is stored. */
export function effectiveValue(rows: readonly { scope: SettingScope; value: unknown }[]) {
  for (const scope of SCOPE_PRECEDENCE) {
    const row = rows.find((candidate) => candidate.scope === scope);
    if (row) return { found: true as const, scope, value: row.value };
  }
  return { found: false as const };
}

function serializeValue(value: unknown, key: string): string {
  const schema = KNOWN_SETTINGS.get(key);
  if (schema) {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw AppError.validation(zodIssuesToDetails(parsed.error, 'value'));
  }
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MAX_SETTING_VALUE_BYTES) {
    throw AppError.validation([
      { field: 'value', issue: `must be at most ${String(MAX_SETTING_VALUE_BYTES)} bytes as JSON` },
    ]);
  }
  return json;
}

function toDto(row: SystemSettingRow): SystemSettingDto {
  return {
    id: row.id,
    scope: row.scope,
    organizationId: row.organization_id,
    schoolId: row.school_id,
    key: row.key,
    value: row.value,
    description: row.description,
    editable: row.scope !== 'GLOBAL',
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    createdBy: row.created_by,
    updatedBy: row.updated_by,
  };
}

/**
 * Centralized system configuration (OES-1). Organization Admins manage ORGANIZATION and SCHOOL
 * settings of their own organization. GLOBAL settings apply to every organization and are
 * written by migrations or operators, never through the API. Values are never written to
 * audit events or logs (only key and scope), because a setting may hold sensitive data.
 */
export class SystemSettingsService {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly audit: Auditor;
      readonly cache?: CacheService;
    },
  ) {}

  /** After a committed change: the organization's cached effective settings are dropped. */
  private async invalidate(organizationId: string | null): Promise<void> {
    if (organizationId && this.deps.cache) {
      await this.deps.cache.deleteByPattern(CacheKeys.tenantSettingsPattern(organizationId));
    }
  }

  async list(principal: Principal, query: ListSystemSettingsQuery): Promise<SystemSettingDto[]> {
    const rows = await new SystemSettingsRepository(this.deps.db).list(
      requireTenant(principal),
      query,
    );
    return rows.map(toDto);
  }

  async get(principal: Principal, id: string): Promise<SystemSettingDto> {
    const row = await new SystemSettingsRepository(this.deps.db).findById(
      requireTenant(principal),
      id,
    );
    if (!row) throw AppError.notFound('system setting');
    return toDto(row);
  }

  async create(principal: Principal, body: CreateSystemSettingBody): Promise<SystemSettingDto> {
    const tenant = requireTenant(principal);
    refuseManaged(body.key);
    const value = serializeValue(body.value, body.key);
    const schoolId = body.scope === 'SCHOOL' ? (body.schoolId ?? null) : null;
    if (body.scope === 'ORGANIZATION' && tenant.schoolId != null) throw AppError.forbidden();

    const row = await withTransaction(this.deps.db, async (trx) => {
      if (schoolId !== null) {
        const ownSchool = tenant.schoolId == null || tenant.schoolId === schoolId;
        const exists = await new SchoolsService(trx).isActiveSchool(
          tenant.organizationId,
          schoolId,
          trx,
        );
        if (!ownSchool || !exists) throw AppError.notFound('school');
      }
      try {
        return await new SystemSettingsRepository(trx).create({
          scope: body.scope,
          organization_id: tenant.organizationId,
          school_id: schoolId,
          key: body.key,
          value,
          description: body.description ?? null,
          created_by: principal.userId,
          updated_by: principal.userId,
        });
      } catch (error) {
        if (uniqueViolationConstraint(error) !== null) {
          throw AppError.conflict('This setting already exists for that scope; update it instead.');
        }
        throw error;
      }
    });

    await this.invalidate(row.organization_id);
    await this.recordAudit('system-settings.setting.created', row);
    return toDto(row);
  }

  async update(
    principal: Principal,
    id: string,
    body: UpdateSystemSettingBody,
  ): Promise<SystemSettingDto> {
    const tenant = requireTenant(principal);
    const row = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SystemSettingsRepository(trx);
      const current = await this.loadEditable(repository, tenant, id);
      return repository.update(current.id, {
        ...(body.value !== undefined ? { value: serializeValue(body.value, current.key) } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        updated_by: principal.userId,
      });
    });
    await this.invalidate(row.organization_id);
    await this.recordAudit('system-settings.setting.updated', row, {
      changed: Object.keys(body),
    });
    return toDto(row);
  }

  async remove(principal: Principal, id: string): Promise<void> {
    const tenant = requireTenant(principal);
    const row = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SystemSettingsRepository(trx);
      const current = await this.loadEditable(repository, tenant, id);
      await repository.delete(current.id);
      return current;
    });
    await this.invalidate(row.organization_id);
    await this.recordAudit('system-settings.setting.deleted', row);
  }

  private async loadEditable(
    repository: SystemSettingsRepository,
    tenant: TenantRef,
    id: string,
  ): Promise<SystemSettingRow> {
    const current = await repository.findById(tenant, id);
    if (!current) throw AppError.notFound('system setting');
    refuseManaged(current.key);
    if (current.scope === 'GLOBAL') {
      throw AppError.forbidden('Global settings are managed by deployment, not through the API.');
    }
    if (current.scope === 'ORGANIZATION' && tenant.schoolId != null) throw AppError.forbidden();
    return current;
  }

  private async recordAudit(
    action: string,
    row: SystemSettingRow,
    extra: Readonly<Record<string, unknown>> = {},
  ): Promise<void> {
    await this.deps.audit.record({
      action,
      outcome: 'success',
      resource: { type: 'system-setting', id: row.id },
      tenant: row.organization_id
        ? { organizationId: row.organization_id, schoolId: row.school_id }
        : null,
      metadata: { key: row.key, scope: row.scope, ...extra },
    });
  }
}

/**
 * `TenantSettingsProvider` backed by `system_settings`: the most specific stored value wins
 * (school, then organization, then GLOBAL). A stored value that fails the caller's schema is
 * logged and ignored, so the caller falls back to its default instead of failing.
 */
export class DbTenantSettingsProvider implements TenantSettingsProvider {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly logger: Logger;
      /**
       * Optional cache of the effective (raw) value per tenant and key (docs/caching.md,
       * category `config`). Writes through the settings APIs invalidate it after commit;
       * GLOBAL values (changed only by deployment) refresh within `cacheTtlSeconds`.
       */
      readonly cache?: CacheService;
      readonly cacheTtlSeconds?: number;
    },
  ) {}

  private async effective(tenant: TenantRef, key: string) {
    const load = async () =>
      effectiveValue(await new SystemSettingsRepository(this.deps.db).findApplicable(tenant, key));
    const { cache, cacheTtlSeconds } = this.deps;
    if (!cache || !cacheTtlSeconds) return load();
    return cache.getOrSet(
      CacheKeys.tenantSetting(tenant.organizationId, tenant.schoolId ?? null, key),
      load,
      // "Not configured" is cached too: most lookups find no override.
      { ttlSeconds: cacheTtlSeconds, shouldCache: () => true },
    );
  }

  async get<T>(tenant: TenantRef, key: string, schema: ZodType<T>): Promise<T | undefined> {
    const effective = await this.effective(tenant, key);
    if (!effective.found) return undefined;
    const parsed = schema.safeParse(effective.value);
    if (parsed.success) return parsed.data;
    this.deps.logger.warn(
      { key, scope: effective.scope, organizationId: tenant.organizationId },
      'stored system setting does not match its schema; using the default',
    );
    return undefined;
  }
}
