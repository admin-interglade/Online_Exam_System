import { createHash } from 'node:crypto';

import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant, type TenantRef } from '../../common/security/tenant.js';
import {
  detectFileType,
  generateStorageKey,
  MIME_BY_TYPE,
} from '../../common/security/upload-policy.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import type {
  CreateSchoolBody,
  ExportSchoolsQuery,
  ListSchoolsQuery,
  SchoolDto,
  SchoolOptionsDto,
  SchoolPageDto,
  UpdateSchoolBody,
} from './school-management.schemas.js';
import {
  generateSchoolCode,
  INDIAN_STATES,
  LOGO_CONTENT_TYPES,
  type LogoContentType,
  normalizeGrades,
  normalizeSchoolPhone,
  SCHOOL_BOARDS,
  SCHOOL_CODE_PATTERN,
  SCHOOL_FIELD_LIMITS,
  SCHOOL_GRADES,
  SCHOOL_STATUSES,
  type SchoolStatus,
} from './school-rules.js';
import { type SchoolFilters, type SchoolRecord, SchoolsRepository } from './schools.repository.js';

export interface SchoolManagementDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly storage: ObjectStorageProvider;
  readonly logoMaxBytes: number;
  readonly exportMaxRows: number;
}

/** Attempts at finding a free generated code before giving up (collisions are very rare). */
const CODE_ATTEMPTS = 10;

const BOARD_NAMES = new Map<string, string>(SCHOOL_BOARDS.map((board) => [board.code, board.name]));

type LogoRef = { id: string; content_type: LogoContentType; size_bytes: number } | undefined;

function toDto(row: SchoolRecord, logo: LogoRef): SchoolDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    board: row.board,
    address: row.address,
    city: row.city,
    state: row.state,
    contactPerson: row.contact_person,
    email: row.email,
    phone: row.phone,
    logo: logo ? { id: logo.id, contentType: logo.content_type, sizeBytes: logo.size_bytes } : null,
    grades: row.grades ?? [],
    status: row.is_active ? 'ACTIVE' : 'DEACTIVATED',
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function filtersOf(query: ExportSchoolsQuery): SchoolFilters {
  return {
    q: query.q === '' ? undefined : query.q,
    status: query.status,
    board: query.board,
    state: query.state,
    city: query.city,
  };
}

/** Byte-order mark so spreadsheet apps read the file as UTF-8. */
const UTF8_BOM = String.fromCharCode(0xfeff);

/** Spreadsheet apps run cells starting with these as formulas (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(value: string | null): string {
  if (value === null) return '';
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const SCHOOL_EXPORT_COLUMNS = [
  'School name',
  'School code',
  'Board / affiliation',
  'Address',
  'City',
  'State',
  'Contact person',
  'Email',
  'Phone',
  'Grades offered',
  'Status',
  'Created at (UTC)',
] as const;

/** Uniqueness conflicts on insert/update, mapped to their client-facing errors. */
function conflictFor(error: unknown): AppError | null {
  const constraint = uniqueViolationConstraint(error);
  if (constraint === 'uq_schools_organization_code') return new AppError('SCHOOL_CODE_TAKEN');
  if (constraint === 'uq_schools_organization_name') return new AppError('SCHOOL_NAME_TAKEN');
  return null;
}

/**
 * School management for Portal Admins (ADR 0008): list, export, create, edit, activate,
 * deactivate and logo uploads. Every call is scoped to the caller's organization; schools of
 * other organizations are 404. School Admin accounts and invitations belong to the auth module.
 */
export class SchoolManagementService {
  constructor(private readonly deps: SchoolManagementDeps) {}

  options(): SchoolOptionsDto {
    return {
      boards: SCHOOL_BOARDS.map((board) => ({ code: board.code, name: board.name })),
      states: [...INDIAN_STATES],
      grades: [...SCHOOL_GRADES],
      statuses: [...SCHOOL_STATUSES],
      code: {
        minLength: SCHOOL_FIELD_LIMITS.codeMin,
        maxLength: SCHOOL_FIELD_LIMITS.codeMax,
        pattern: SCHOOL_CODE_PATTERN.source,
      },
      logo: { contentTypes: [...LOGO_CONTENT_TYPES], maxBytes: this.deps.logoMaxBytes },
      export: { maxRows: this.deps.exportMaxRows },
    };
  }

  async list(principal: Principal, query: ListSchoolsQuery): Promise<SchoolPageDto> {
    const tenant = this.tenant(principal);
    const repository = new SchoolsRepository(this.deps.db);
    const filters = filtersOf(query);
    const [rows, total] = await Promise.all([
      repository.search(tenant.organizationId, filters, query.sort, toLimitOffset(query)),
      repository.count(tenant.organizationId, filters),
    ]);
    const logos = await this.logosFor(tenant.organizationId, rows);
    return {
      items: rows.map((row) => toDto(row, logos.get(row.logo_id ?? ''))),
      page: buildPageMeta(query, total),
    };
  }

  /** The filtered list as CSV, in the list's order. Refuses lists over `exportMaxRows`. */
  async exportCsv(
    principal: Principal,
    query: ExportSchoolsQuery,
  ): Promise<{ csv: string; rows: number }> {
    const tenant = this.tenant(principal);
    const repository = new SchoolsRepository(this.deps.db);
    const filters = filtersOf(query);
    const total = await repository.count(tenant.organizationId, filters);
    if (total > this.deps.exportMaxRows) {
      throw AppError.validation(
        [
          {
            field: 'query',
            issue: `Narrow the filters: at most ${String(this.deps.exportMaxRows)} schools can be exported at once.`,
          },
        ],
        'Too many schools to export.',
      );
    }
    const rows = await repository.search(tenant.organizationId, filters, query.sort, {
      limit: this.deps.exportMaxRows,
      offset: 0,
    });
    const lines = [SCHOOL_EXPORT_COLUMNS.join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.name,
          row.code,
          row.board ? (BOARD_NAMES.get(row.board) ?? row.board) : null,
          row.address,
          row.city,
          row.state,
          row.contact_person,
          row.email,
          row.phone,
          (row.grades ?? []).join(' '),
          row.is_active ? 'Active' : 'Deactivated',
          row.created_at.toISOString(),
        ]
          .map(csvCell)
          .join(','),
      );
    }
    await this.deps.audit.record({
      action: 'schools.list.exported',
      outcome: 'success',
      resource: { type: 'school' },
      metadata: { rows: rows.length, filters: { ...filters, q: filters.q ? '[set]' : undefined } },
    });
    // BOM so spreadsheet apps read the file as UTF-8.
    return { csv: `${UTF8_BOM}${lines.join('\r\n')}\r\n`, rows: rows.length };
  }

  async get(principal: Principal, id: string): Promise<SchoolDto> {
    const tenant = this.tenant(principal);
    return this.load(this.deps.db, tenant.organizationId, id);
  }

  /** A free code right now. Not reserved: `create` handles a code taken in the meantime. */
  async suggestCode(principal: Principal): Promise<{ code: string }> {
    const tenant = this.tenant(principal);
    return {
      code: await this.freeCode(new SchoolsRepository(this.deps.db), tenant.organizationId),
    };
  }

  async checkCode(
    principal: Principal,
    code: string,
  ): Promise<{ code: string; available: boolean }> {
    const tenant = this.tenant(principal);
    const taken = await new SchoolsRepository(this.deps.db).codeExists(tenant.organizationId, code);
    return { code, available: !taken };
  }

  /**
   * Creates a school. A repeated `requestId` returns the school it created (`replayed`), so a
   * retried submit never makes a second school.
   */
  async create(
    principal: Principal,
    body: CreateSchoolBody,
  ): Promise<{ school: SchoolDto; replayed: boolean }> {
    const tenant = this.tenant(principal);
    const organizationId = tenant.organizationId;

    const previous = await new SchoolsRepository(this.deps.db).findByRequestId(
      organizationId,
      body.requestId,
    );
    if (previous) {
      return { school: await this.load(this.deps.db, organizationId, previous.id), replayed: true };
    }

    let code = body.code;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const school = await withTransaction(this.deps.db, async (trx) => {
          const repository = new SchoolsRepository(trx);
          if (body.logoId) await this.assertLogo(repository, organizationId, body.logoId);
          const id = await repository.insert({
            organization_id: organizationId,
            onboarding_request_id: body.requestId,
            code,
            name: body.name,
            board: body.board,
            address: body.address,
            city: body.city,
            state: body.state,
            contact_person: body.contactPerson,
            email: body.email,
            phone: normalizeSchoolPhone(body.phone),
            logo_id: body.logoId,
            grades: normalizeGrades(body.grades),
            is_active: body.status === 'ACTIVE',
            created_by: principal.userId,
            updated_by: principal.userId,
          });
          return this.load(trx, organizationId, id);
        });
        await this.deps.audit.record({
          action: 'schools.school.created',
          outcome: 'success',
          resource: { type: 'school', id: school.id },
          tenant: { organizationId, schoolId: school.id },
          metadata: { code: school.code, codeSource: body.codeSource, status: school.status },
        });
        return { school, replayed: false };
      } catch (error) {
        const constraint = uniqueViolationConstraint(error);
        if (constraint === 'uq_schools_onboarding_request') {
          // A concurrent retry of the same submit won the race.
          const winner = await new SchoolsRepository(this.deps.db).findByRequestId(
            organizationId,
            body.requestId,
          );
          if (winner) {
            return {
              school: await this.load(this.deps.db, organizationId, winner.id),
              replayed: true,
            };
          }
        }
        const generatedCodeTaken =
          constraint === 'uq_schools_organization_code' && body.codeSource === 'GENERATED';
        if (generatedCodeTaken && attempt < CODE_ATTEMPTS) {
          code = generateSchoolCode();
          continue;
        }
        const conflict = conflictFor(error);
        if (conflict) {
          await this.auditRejected(
            'schools.school.create-rejected',
            null,
            organizationId,
            conflict.code,
          );
          throw conflict;
        }
        throw error;
      }
    }
  }

  /** Changes editable details. The code and status are not editable here. */
  async update(principal: Principal, id: string, body: UpdateSchoolBody): Promise<SchoolDto> {
    const organizationId = this.tenant(principal).organizationId;
    try {
      const school = await withTransaction(this.deps.db, async (trx) => {
        const repository = new SchoolsRepository(trx);
        const current = await repository.findById(organizationId, id, { lock: true });
        if (!current) throw AppError.notFound('school');
        if (body.logoId) await this.assertLogo(repository, organizationId, body.logoId);
        await repository.update(organizationId, id, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.board !== undefined ? { board: body.board } : {}),
          ...(body.address !== undefined ? { address: body.address } : {}),
          ...(body.city !== undefined ? { city: body.city } : {}),
          ...(body.state !== undefined ? { state: body.state } : {}),
          ...(body.contactPerson !== undefined ? { contact_person: body.contactPerson } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(body.phone !== undefined ? { phone: normalizeSchoolPhone(body.phone) } : {}),
          ...(body.logoId !== undefined ? { logo_id: body.logoId } : {}),
          ...(body.grades !== undefined ? { grades: normalizeGrades(body.grades) } : {}),
          updated_by: principal.userId,
        });
        return this.load(trx, organizationId, id);
      });
      await this.deps.audit.record({
        action: 'schools.school.updated',
        outcome: 'success',
        resource: { type: 'school', id },
        tenant: { organizationId, schoolId: id },
        metadata: { changed: Object.keys(body) },
      });
      return school;
    } catch (error) {
      const conflict = conflictFor(error);
      if (conflict) {
        await this.auditRejected(
          'schools.school.update-rejected',
          id,
          organizationId,
          conflict.code,
        );
        throw conflict;
      }
      throw error;
    }
  }

  /**
   * Activates or deactivates a school. Idempotent: `changed` is false when it already had the
   * status. Revoking School Admin sessions is the caller's job (auth module).
   */
  async setStatus(
    principal: Principal,
    id: string,
    status: SchoolStatus,
  ): Promise<{ school: SchoolDto; changed: boolean }> {
    const organizationId = this.tenant(principal).organizationId;
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SchoolsRepository(trx);
      const current = await repository.findById(organizationId, id, { lock: true });
      if (!current) throw AppError.notFound('school');
      const active = status === 'ACTIVE';
      if (current.is_active === active) {
        return { school: await this.load(trx, organizationId, id), changed: false };
      }
      await repository.update(organizationId, id, {
        is_active: active,
        updated_by: principal.userId,
      });
      return { school: await this.load(trx, organizationId, id), changed: true };
    });
    return result;
  }

  /** The school's status for other workflows (e.g. adding a School Admin); 404 when unknown. */
  async statusOf(
    principal: Principal,
    id: string,
  ): Promise<{ id: string; name: string; status: SchoolStatus }> {
    const organizationId = this.tenant(principal).organizationId;
    const row = await new SchoolsRepository(this.deps.db).findById(organizationId, id);
    if (!row) throw AppError.notFound('school');
    return { id: row.id, name: row.name, status: row.is_active ? 'ACTIVE' : 'DEACTIVATED' };
  }

  /**
   * Stores a logo and returns its reference. The type comes from the file's magic bytes and
   * must match the declared Content-Type; the size limit is enforced by the body parser and
   * again here.
   */
  async uploadLogo(
    principal: Principal,
    file: { body: Uint8Array; declaredType: string | undefined },
  ): Promise<{ id: string; contentType: LogoContentType; sizeBytes: number }> {
    const organizationId = this.tenant(principal).organizationId;
    const fail = (issue: string) => AppError.validation([{ field: 'body', issue }]);
    if (file.body.byteLength === 0) throw fail('Choose a logo file.');
    if (file.body.byteLength > this.deps.logoMaxBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE', {
        message: `The logo must be at most ${String(Math.floor(this.deps.logoMaxBytes / 1024))} KB.`,
      });
    }
    const detected = detectFileType(file.body.subarray(0, 16));
    const contentType = detected ? MIME_BY_TYPE[detected] : null;
    const allowed = (LOGO_CONTENT_TYPES as readonly string[]).includes(contentType ?? '');
    if (!detected || !contentType || !allowed) {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
        message: 'The logo must be a PNG, JPEG or WebP image.',
      });
    }
    if (file.declaredType !== contentType) {
      throw fail('The file content does not match its type.');
    }

    const key = generateStorageKey(organizationId, 'school-logos', detected);
    const sha256 = createHash('sha256').update(file.body).digest('hex');
    await this.deps.storage.putObject({
      key,
      body: file.body,
      contentType,
      checksumSha256: sha256,
    });
    const row = await new SchoolsRepository(this.deps.db).insertLogo({
      organization_id: organizationId,
      storage_key: key,
      content_type: contentType as LogoContentType,
      size_bytes: file.body.byteLength,
      sha256,
      uploaded_by: principal.userId,
    });
    await this.deps.audit.record({
      action: 'schools.logo.uploaded',
      outcome: 'success',
      resource: { type: 'school-logo', id: row.id },
      metadata: { contentType, sizeBytes: row.size_bytes, sha256 },
    });
    return { id: row.id, contentType: row.content_type, sizeBytes: row.size_bytes };
  }

  /** The logo bytes of a school, or 404 when it has none. */
  async readLogo(principal: Principal, schoolId: string) {
    const organizationId = this.tenant(principal).organizationId;
    const repository = new SchoolsRepository(this.deps.db);
    const school = await repository.findById(organizationId, schoolId);
    if (!school?.logo_id) throw AppError.notFound('logo');
    const logo = await repository.findLogo(organizationId, school.logo_id);
    const stored = logo ? await this.deps.storage.getObject(logo.storage_key) : null;
    if (!logo || !stored) throw AppError.notFound('logo');
    return { body: stored.body, contentType: logo.content_type };
  }

  // --- helpers --------------------------------------------------------------------------------

  /** Management is organization-level: school-scoped principals never get here. */
  private tenant(principal: Principal): TenantRef {
    const tenant = requireTenant(principal);
    if (tenant.schoolId != null) throw AppError.forbidden(undefined, 'school-scoped-principal');
    return tenant;
  }

  private async load(db: DbExecutor, organizationId: string, id: string): Promise<SchoolDto> {
    const repository = new SchoolsRepository(db);
    const row = await repository.findById(organizationId, id);
    if (!row) throw AppError.notFound('school');
    const logo = row.logo_id ? await repository.findLogo(organizationId, row.logo_id) : undefined;
    return toDto(row, logo);
  }

  private async logosFor(organizationId: string, rows: readonly SchoolRecord[]) {
    const repository = new SchoolsRepository(this.deps.db);
    const ids = [...new Set(rows.flatMap((row) => (row.logo_id ? [row.logo_id] : [])))];
    const logos = await repository.findLogos(organizationId, ids);
    return new Map(logos.map((logo) => [logo.id, logo] as const));
  }

  private async assertLogo(repository: SchoolsRepository, organizationId: string, logoId: string) {
    if (!(await repository.findLogo(organizationId, logoId))) {
      throw AppError.validation([{ field: 'body.logoId', issue: 'Upload the logo again.' }]);
    }
  }

  private async freeCode(repository: SchoolsRepository, organizationId: string): Promise<string> {
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      const code = generateSchoolCode();
      if (!(await repository.codeExists(organizationId, code))) return code;
    }
    throw new AppError('SERVICE_UNAVAILABLE', {
      message: 'Could not generate a free school code. Try again.',
    });
  }

  private async auditRejected(
    action: string,
    schoolId: string | null,
    organizationId: string,
    reason: string,
  ) {
    await this.deps.audit.record({
      action,
      outcome: 'failure',
      resource: { type: 'school', id: schoolId },
      tenant: { organizationId, schoolId },
      metadata: { reason },
    });
  }
}
