import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { sanitizeLogValue } from '../../observability/log-sanitizer.js';
import {
  DEFAULT_SUPPORT_SCHOOL_ADMIN_ACCESS,
  SUPPORT_SCHOOL_ADMIN_ACCESS_SETTING,
} from '../system-settings/index.js';

import type {
  AdminSupportRepository,
  AttemptListRow,
  AttemptRow,
  TimelineRow,
} from './admin-support.repository.js';
import {
  allowedMetadata,
  describeEvent,
  displayInitials,
  examLevel,
  isTimelineSource,
  isTimelineStatus,
  isTimelineType,
  STUDENT_ATTEMPTS_LIMIT,
  supportLinks,
  titleFor,
} from './admin-support.rules.js';
import type {
  AttemptSummaryDto,
  StudentAttemptsDto,
  TimelineDto,
  TimelineEventDto,
  TimelineQuery,
} from './admin-support.schemas.js';

/**
 * The admin support lookup (docs/admin-support-api.md): a student's attempts and one attempt's
 * event timeline, for Portal, Organization and (when the organization allows it) School Admins.
 *
 * Isolation is decided here, on the server: an organization-level admin sees their own
 * organization, a school admin their own school, and everything else answers 404 (never 403, so
 * an id of another tenant cannot be probed). Every lookup, allowed or refused, is audited, with
 * the target ids and filters but never the data returned.
 */
export class AdminSupportService {
  constructor(
    private readonly deps: AppDependencies,
    private readonly repo: AdminSupportRepository,
  ) {}

  async studentAttempts(principal: Principal, studentId: string): Promise<StudentAttemptsDto> {
    const tenant = await this.authorize(principal, 'student', studentId, 'student-attempts');
    const student = await this.repo.findStudent(studentId);
    if (!student || !this.inScope(tenant, student.organization_id, student.school_id)) {
      await this.audit('student-attempts', 'denied', 'student', studentId, { reason: 'not-found' });
      throw new AppError('STUDENT_NOT_FOUND');
    }
    const rows = await this.repo.listAttempts(studentId, STUDENT_ATTEMPTS_LIMIT);
    const truncated = rows.length > STUDENT_ATTEMPTS_LIMIT;
    const attempts = rows.slice(0, STUDENT_ATTEMPTS_LIMIT).map(toAttemptListItem);
    await this.audit('student-attempts', 'success', 'student', studentId, {
      attempts: attempts.length,
    });
    return {
      student: {
        studentId: student.user_id,
        displayName: displayInitials(student.full_name),
        schoolName: student.school_name,
        categoryName: student.category_name,
      },
      attempts,
      truncated,
    };
  }

  async timeline(
    principal: Principal,
    attemptId: string,
    query: TimelineQuery,
  ): Promise<TimelineDto> {
    const tenant = await this.authorize(principal, 'exam-attempt', attemptId, 'attempt-timeline');
    const attempt = await this.repo.findAttempt(attemptId);
    if (!attempt || !this.inScope(tenant, attempt.organization_id, attempt.school_id)) {
      await this.audit('attempt-timeline', 'denied', 'exam-attempt', attemptId, {
        reason: 'not-found',
      });
      throw new AppError('ATTEMPT_NOT_FOUND');
    }
    const offset = (query.page - 1) * query.limit;
    const { rows, total } = await this.repo.timelinePage(
      attemptId,
      { from: query.from ?? null, to: query.to ?? null, types: query.eventType ?? null },
      query.limit,
      offset,
    );
    await this.audit('attempt-timeline', 'success', 'exam-attempt', attemptId, {
      page: query.page,
      limit: query.limit,
      ...(query.from ? { from: query.from.toISOString() } : {}),
      ...(query.to ? { to: query.to.toISOString() } : {}),
      ...(query.eventType ? { eventType: query.eventType.join(',') } : {}),
      returned: rows.length,
    });
    const links = supportLinks(
      {
        grafana: this.deps.config.support.links.grafana,
        logs: this.deps.config.support.links.logs,
        trace: this.deps.config.support.links.trace,
        sentry: this.deps.config.support.links.sentry,
      },
      attemptId,
    );
    return {
      attempt: toAttemptSummary(attempt),
      items: rows.flatMap((row) => {
        const event = toEvent(row);
        return event ? [event] : [];
      }),
      pagination: {
        page: query.page,
        limit: query.limit,
        pageSize: query.limit,
        totalItems: total,
        totalPages: Math.ceil(total / query.limit),
      },
      ...(Object.keys(links).length > 0 ? { links } : {}),
    };
  }

  /**
   * Who may look: Portal and Organization Admins (the organization), School Admins only when
   * `support.school-admin-access` is on for their organization (their school). Anyone else
   * never reaches here (the route needs `support:read`), but the role is checked again.
   */
  private async authorize(
    principal: Principal,
    resourceType: string,
    resourceId: string,
    action: 'student-attempts' | 'attempt-timeline',
  ): Promise<{ organizationId: string; schoolId: string | null }> {
    const tenant = requireTenant(principal);
    const central =
      principal.roles.includes(ROLES.PORTAL_ADMIN) ||
      principal.roles.includes(ROLES.ORGANIZATION_ADMIN);
    if (central) return { organizationId: tenant.organizationId, schoolId: null };
    if (principal.roles.includes(ROLES.SCHOOL_ADMIN) && tenant.schoolId) {
      const enabled =
        (await this.deps.tenantSettings.get(
          { organizationId: tenant.organizationId },
          SUPPORT_SCHOOL_ADMIN_ACCESS_SETTING.key,
          SUPPORT_SCHOOL_ADMIN_ACCESS_SETTING.schema,
        )) ?? DEFAULT_SUPPORT_SCHOOL_ADMIN_ACCESS;
      if (enabled) return { organizationId: tenant.organizationId, schoolId: tenant.schoolId };
      await this.audit(action, 'denied', resourceType, resourceId, { reason: 'school-admin-off' });
      throw new AppError('SUPPORT_ACCESS_DISABLED');
    }
    await this.audit(action, 'denied', resourceType, resourceId, { reason: 'role' });
    throw AppError.forbidden();
  }

  private inScope(
    tenant: { organizationId: string; schoolId: string | null },
    organizationId: string,
    schoolId: string | null,
  ): boolean {
    if (tenant.organizationId !== organizationId) return false;
    return tenant.schoolId === null || tenant.schoolId === schoolId;
  }

  private async audit(
    action: 'student-attempts' | 'attempt-timeline',
    outcome: 'success' | 'denied',
    resourceType: string,
    resourceId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit.record({
      action: `support.${action}.${outcome === 'success' ? 'viewed' : 'refused'}`,
      outcome,
      resource: { type: resourceType, id: resourceId },
      metadata,
    });
  }
}

function toAttemptListItem(row: AttemptListRow): StudentAttemptsDto['attempts'][number] {
  return {
    attemptId: row.id,
    examId: row.exam_id,
    examName: row.exam_name,
    examLevel: examLevel(row.level_code, row.level_sequence),
    attemptNumber: row.attempt_number,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    submittedAt: row.submitted_at ? row.submitted_at.toISOString() : null,
  };
}

function toAttemptSummary(row: AttemptRow): AttemptSummaryDto {
  return { ...toAttemptListItem(row), studentId: row.student_id };
}

/**
 * One source row as an event: the type and status come from the database mapping (the browser
 * infers nothing), the title and description from the type, and the metadata passes the
 * per-type allow-list and then the shared log sanitizer. A row with an unknown type, status or
 * source (a database newer than this code) is skipped rather than shown wrongly.
 */
export function toEvent(row: TimelineRow): TimelineEventDto | null {
  if (!isTimelineType(row.type) || !isTimelineStatus(row.status) || !isTimelineSource(row.source)) {
    return null;
  }
  const metadata = sanitizeLogValue(allowedMetadata(row.type, row.metadata));
  return {
    id: row.id,
    occurredAt: row.occurred_at.toISOString(),
    type: row.type,
    status: row.status,
    title: titleFor(row.type, metadata),
    description: describeEvent(row.type, metadata),
    correlationId: row.correlation_id,
    requestId: row.request_id,
    service: row.service,
    source: row.source,
    metadata,
  };
}
