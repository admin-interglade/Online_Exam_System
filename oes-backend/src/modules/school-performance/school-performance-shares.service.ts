import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { EmailProvider } from '../../integrations/email/email-provider.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import type { OrganizationScope } from '../organization-dashboard/index.js';

import { SchoolPerformanceRepository } from './school-performance.repository.js';
import type {
  CreateShareBody,
  RecipientsDto,
  SchoolDetailDto,
  SharedReportDto,
  SharedReportsQuery,
  ShareDto,
  SharesQuery,
  ShareSummaryDto,
} from './school-performance.schemas.js';
import { SchoolPerformanceService } from './school-performance.service.js';
import type { SchoolPerformanceShareRow } from './school-performance.tables.js';

export interface SchoolPerformanceSharesDeps {
  readonly db: Kysely<Database>;
  readonly email: EmailProvider;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly timeZone: string;
  /** Frontend origin for the link in the email (derived from the invitation page URL). */
  readonly appOrigin: string;
  readonly now?: () => Date;
}

/** The School Admin's school, from the session only. */
export interface SchoolScope {
  readonly organizationId: string;
  readonly schoolId: string;
}

export function requireSchoolScope(principal: Principal): SchoolScope {
  const tenant = principal.tenant;
  if (!tenant?.schoolId) throw AppError.forbidden(undefined, 'no-school-scope');
  return { organizationId: tenant.organizationId, schoolId: tenant.schoolId };
}

type ShareRow = SchoolPerformanceShareRow & { school_name: string; shared_by_name: string | null };

/**
 * Sharing a school's performance report with that school's School Admins (ADR 0019). The report
 * is frozen as a snapshot (the school-detail aggregates: no student data, nothing about other
 * schools beyond rank positions and organization-wide averages). Recipients are the school's
 * ACTIVE School Admins at the moment of sharing, resolved on the server; each gets an email that
 * only links to the in-app page (the email carries no figures and no token). A repeated
 * submission with the same `requestId` returns the first share and sends nothing again.
 */
export class SchoolPerformanceSharesService {
  private readonly analytics: SchoolPerformanceService;

  constructor(private readonly deps: SchoolPerformanceSharesDeps) {
    this.analytics = new SchoolPerformanceService({
      db: deps.db,
      timeZone: deps.timeZone,
      ...(deps.now ? { now: deps.now } : {}),
    });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new SchoolPerformanceRepository(this.deps.db);
  }

  /** Who a share for this school would reach (for the review step). 404 outside the organization. */
  async recipients(scope: OrganizationScope, schoolId: string): Promise<RecipientsDto> {
    const repository = this.repository();
    const school = await repository.school(scope, schoolId);
    if (!school) throw AppError.notFound('school');
    const admins = await repository.schoolAdmins(scope, schoolId);
    return {
      school: { id: school.id, code: school.code, name: school.name, isActive: school.is_active },
      recipients: admins.map((admin) => ({ id: admin.id, name: admin.name, email: admin.email })),
    };
  }

  async create(
    scope: OrganizationScope,
    actorId: string,
    body: CreateShareBody,
  ): Promise<{ share: ShareDto; replayed: boolean }> {
    const repository = this.repository();
    const earlier = await repository.findShareByRequest(scope, actorId, body.requestId);
    if (earlier) {
      if (earlier.school_id !== body.schoolId) {
        throw AppError.conflict(
          'This request id was already used to share another school’s report.',
        );
      }
      return { share: await this.get(scope, earlier.id), replayed: true };
    }

    const school = await repository.school(scope, body.schoolId);
    if (!school) throw AppError.notFound('school');
    if (!school.is_active) {
      throw AppError.conflict(
        'This school is inactive, so its School Admins cannot sign in to see the report.',
      );
    }
    const admins = await repository.schoolAdmins(scope, body.schoolId);
    if (admins.length === 0) {
      await this.deps.audit.record({
        action: 'school-performance.report.shared',
        outcome: 'failure',
        actor: { type: 'user', id: actorId },
        resource: { type: 'school', id: body.schoolId },
        tenant: { organizationId: scope.organizationId, schoolId: body.schoolId },
        metadata: { reason: 'NO_RECIPIENTS' },
      });
      throw AppError.conflict('This school has no active School Admin to share the report with.');
    }
    const report = await this.analytics.schoolDetail(scope, body.schoolId, body.filters);
    const filters = stripUndefined(body.filters);
    const at = this.now();

    let share: SchoolPerformanceShareRow;
    try {
      share = await withTransaction(this.deps.db, async (trx) => {
        const rows = new SchoolPerformanceRepository(trx);
        const created = await rows.insertShare({
          scope,
          schoolId: body.schoolId,
          sharedBy: actorId,
          requestId: body.requestId,
          filters,
          snapshot: report,
          message: body.message && body.message !== '' ? body.message : null,
          at,
        });
        await rows.insertRecipients(
          created.id,
          admins.map((admin) => ({ userId: admin.id, email: admin.email })),
        );
        return created;
      });
    } catch (error: unknown) {
      // A concurrent double submission: the other request created it; return that one.
      if (uniqueViolationConstraint(error) === 'uq_school_performance_shares_request') {
        const existing = await repository.findShareByRequest(scope, actorId, body.requestId);
        if (existing) return { share: await this.get(scope, existing.id), replayed: true };
      }
      throw error;
    }

    let sent = 0;
    for (const admin of admins) {
      try {
        await this.deps.email.send({
          to: [admin.email],
          subject: `A performance report for ${school.name} has been shared with you`,
          text: [
            `Hello ${admin.name ?? ''}`.trim() + ',',
            `Your organization has shared a school performance report for ${school.name}.`,
            'Sign in to the Online Examination System to view it:',
            `${this.deps.appOrigin}/app/school/shared-reports/${share.id}`,
          ].join('\n\n'),
          template: 'school-performance-shared',
          // One message per share and recipient, even if this code runs twice.
          idempotencyKey: `school-performance-share:${share.id}:${admin.id}`,
        });
        await repository.markDelivered(share.id, admin.id, this.now());
        sent += 1;
      } catch (error: unknown) {
        this.deps.logger.warn({ err: error, shareId: share.id }, 'shared report email failed');
      }
    }

    await this.deps.audit.record({
      action: 'school-performance.report.shared',
      outcome: 'success',
      actor: { type: 'user', id: actorId },
      resource: { type: 'school-performance-share', id: share.id },
      tenant: { organizationId: scope.organizationId, schoolId: body.schoolId },
      metadata: {
        schoolId: body.schoolId,
        recipients: admins.length,
        emailsSent: sent,
        emailsFailed: admins.length - sent,
        filters,
      },
    });
    return { share: await this.get(scope, share.id), replayed: false };
  }

  async list(scope: OrganizationScope, query: SharesQuery) {
    const rows = await this.repository().listShares(scope, {
      schoolId: query.schoolId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    const items = await this.summaries(rows);
    return { items, page: buildPageMeta(query, Number(rows[0]?.total ?? 0)) };
  }

  async get(scope: OrganizationScope, id: string): Promise<ShareDto> {
    const row = await this.repository().findShare(scope, id);
    if (!row) throw AppError.notFound('share');
    const [summary] = await this.summaries([row]);
    if (!summary) throw AppError.notFound('share');
    return { ...summary, report: row.snapshot as unknown as SchoolDetailDto };
  }

  private async summaries(rows: readonly ShareRow[]): Promise<ShareSummaryDto[]> {
    const recipients = await this.repository().recipients(rows.map((row) => row.id));
    return rows.map((row) => ({
      id: row.id,
      school: { id: row.school_id, name: row.school_name },
      sharedAt: row.shared_at.toISOString(),
      sharedBy: { id: row.shared_by, name: row.shared_by_name },
      filters: row.filters,
      message: row.message,
      recipients: recipients
        .filter((recipient) => recipient.share_id === row.id)
        .map((recipient) => ({
          id: recipient.user_id,
          name: recipient.name,
          email: recipient.email,
          deliveryStatus: recipient.delivery_status,
          deliveredAt: recipient.delivered_at?.toISOString() ?? null,
          viewedAt: recipient.viewed_at?.toISOString() ?? null,
        })),
    }));
  }

  // --- School Admin side ---------------------------------------------------------------------

  /** Reports shared with the caller's own school (from the session), newest first. */
  async listForSchool(scope: SchoolScope, query: SharedReportsQuery) {
    const rows = await this.repository().listShares(
      { organizationId: scope.organizationId },
      {
        schoolId: scope.schoolId,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      },
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        sharedAt: row.shared_at.toISOString(),
        sharedBy: row.shared_by_name,
        filters: row.filters,
        message: row.message,
      })),
      page: buildPageMeta(query, Number(rows[0]?.total ?? 0)),
    };
  }

  /** One shared report; another school's share is 404. The first view is recorded. */
  async getForSchool(scope: SchoolScope, userId: string, id: string): Promise<SharedReportDto> {
    const row = await this.repository().findShare(
      { organizationId: scope.organizationId },
      id,
      scope.schoolId,
    );
    if (!row) throw AppError.notFound('report');
    await this.repository().markViewed(row.id, userId, this.now());
    await this.deps.audit.record({
      action: 'school-performance.shared-report.viewed',
      outcome: 'success',
      actor: { type: 'user', id: userId },
      resource: { type: 'school-performance-share', id: row.id },
      tenant: { organizationId: scope.organizationId, schoolId: scope.schoolId },
    });
    return {
      id: row.id,
      sharedAt: row.shared_at.toISOString(),
      sharedBy: row.shared_by_name,
      filters: row.filters,
      message: row.message,
      report: row.snapshot as unknown as SchoolDetailDto,
    };
  }
}

function stripUndefined(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}
