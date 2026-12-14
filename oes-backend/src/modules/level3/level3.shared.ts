import type { Kysely } from 'kysely';

import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import { hasAnyRole, type Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';

import type { ExamInfo, Level3Repository } from './level3.repository.js';

/** What every Level 3 service needs (docs/level3-api.md). */
export interface Level3Deps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly storage: ObjectStorageProvider;
  /** The organization time zone: slot times are local times in it. */
  readonly timeZone: string;
  readonly signingSecret: string;
  /** Base URL of the web app the admit card QR code points at. */
  readonly publicBaseUrl: string;
  readonly logger?: { error(object: unknown, message: string): void };
  readonly now?: () => Date;
}

export interface Caller {
  readonly userId: string;
  readonly organizationId: string;
  readonly central: boolean;
  /** Set for a school administrator: every read is confined to this school. */
  readonly schoolId: string | null;
}

const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/** Central administrators, or a school administrator confined to their school (read access). */
export function callerOf(principal: Principal): Caller {
  const tenant = requireTenant(principal);
  const central = hasAnyRole(principal, CENTRAL);
  if (!central) {
    if (!principal.roles.includes(ROLES.SCHOOL_ADMIN) || !tenant.schoolId) {
      throw AppError.forbidden(undefined, 'level3-admin-required');
    }
  }
  return {
    userId: principal.userId,
    organizationId: tenant.organizationId,
    central,
    schoolId: central ? null : (tenant.schoolId ?? null),
  };
}

/** Central administrators only (every mutation). */
export function centralOf(principal: Principal): Caller {
  const caller = callerOf(principal);
  if (!caller.central) throw AppError.forbidden(undefined, 'central-admin-required');
  return caller;
}

export const clock = (deps: Level3Deps): Date => (deps.now ? deps.now() : new Date());

export async function record(deps: Level3Deps, event: AuditInput): Promise<void> {
  try {
    await deps.audit.record(event);
  } catch (error) {
    deps.logger?.error({ err: error }, 'level 3 audit failed');
  }
}

/** The exam as a Level 3 exam of the caller's organization, or 404 / 400. */
export async function level3Exam(
  repository: Level3Repository,
  organizationId: string,
  examId: string,
): Promise<ExamInfo> {
  const exam = await repository.exam(organizationId, examId);
  if (!exam) throw AppError.notFound('exam');
  if (exam.level_sequence !== 3) {
    throw AppError.validation([{ field: 'examId', issue: 'This is not a Level 3 exam.' }]);
  }
  return exam;
}

export const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);
export const toNumber = (value: string | null): number | null =>
  value === null ? null : Number(value);
