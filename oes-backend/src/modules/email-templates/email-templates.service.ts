import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { maskEmail } from '../../common/security/redaction.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { EmailProvider } from '../../integrations/email/email-provider.js';
import type { IdempotencyStore } from '../../integrations/webhooks/idempotency.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import {
  EMAIL_EVENT_TYPES,
  EMAIL_EVENTS,
  EMAIL_LANGUAGES,
  emailEventLabel,
  type EmailEventType,
  emailLanguageLabel,
  isEmailEventType,
  placeholdersFor,
} from './email-templates.catalog.js';
import {
  EmailTemplatesRepository,
  type TemplateSummaryRow,
  type VersionWithPeopleRow,
} from './email-templates.repository.js';
import {
  markAsTest,
  previewData,
  previewMissingMarker,
  renderEmail,
  SAVE_STATUSES,
  TEMPLATE_LIMITS,
  TEMPLATE_STATUSES,
  type TemplateContent,
  unsafeHtmlIssues,
  validateTemplateContent,
  validationIssues,
} from './email-templates.rules.js';
import type {
  ChangeStatusBody,
  CreateTemplateBody,
  ListTemplatesQuery,
  PreviewDraftBody,
  PreviewDto,
  PreviewTemplateBody,
  SendTestBody,
  TemplateDto,
  TemplateSummaryDto,
  TestResultDto,
  UpdateTemplateBody,
  VersionDto,
  VersionSummaryDto,
} from './email-templates.schemas.js';

export interface EmailTemplatesDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly email: EmailProvider;
  readonly idempotency: IdempotencyStore;
  readonly now?: () => Date;
}

/** How long a test-email `requestId` is remembered. */
const TEST_REQUEST_TTL_SECONDS = 3600;

const person = (id: string | null, name: string | null) => (id ? { id, name } : null);

function toSummary(row: TemplateSummaryRow): TemplateSummaryDto {
  return {
    id: row.id,
    templateName: row.name,
    eventType: row.event_type,
    eventLabel: emailEventLabel(row.event_type),
    language: row.language,
    languageLabel: emailLanguageLabel(row.language),
    version: row.version,
    subject: row.subject,
    status: row.status,
    latestVersionStatus: row.latest_status,
    activeVersion: row.active_version,
    createdBy: person(row.created_by, row.created_by_name),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const contentOf = (row: {
  subject: string;
  html_body: string;
  text_body: string;
}): TemplateContent => ({
  subject: row.subject,
  htmlBody: row.html_body,
  textBody: row.text_body,
});

function toVersionSummary(row: VersionWithPeopleRow): VersionSummaryDto {
  return {
    version: row.version,
    subject: row.subject,
    status: row.status,
    isActive: row.status === 'ACTIVE',
    createdBy: person(row.created_by, row.created_by_name),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    activatedAt: row.activated_at?.toISOString() ?? null,
  };
}

/**
 * Email template management for Portal Admins. A template belongs to one organization, event type
 * and language, and its content lives in numbered versions:
 *
 * - Saving changes a DRAFT version in place; when the latest version is ACTIVE or INACTIVE the
 *   save creates the next version instead. Versions that were ever usable are never rewritten,
 *   so an email already queued keeps the content it was created with.
 * - Only the status endpoint activates, and only after the placeholder validation passes.
 * - Previews and test emails render through the same engine as real emails, with sample data.
 *   A test email is sent straight to the provider: it creates no notification record and starts
 *   no business event.
 */
export class EmailTemplatesService {
  constructor(private readonly deps: EmailTemplatesDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository(db: ConstructorParameters<typeof EmailTemplatesRepository>[0] = this.deps.db) {
    return new EmailTemplatesRepository(db);
  }

  /** Templates are organization-wide: a school-scoped session never manages them. */
  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private eventOf(row: { event_type: string }): EmailEventType {
    if (!isEmailEventType(row.event_type)) {
      throw AppError.conflict(
        'This template belongs to an event type that is no longer supported.',
      );
    }
    return row.event_type;
  }

  private assertSafeHtml(htmlBody: string): void {
    const issues = unsafeHtmlIssues(htmlBody);
    if (issues.length > 0) {
      throw AppError.validation(issues.map((issue) => ({ field: 'body.htmlBody', issue })));
    }
  }

  options() {
    return {
      eventTypes: EMAIL_EVENT_TYPES.map((code) => ({
        code,
        label: EMAIL_EVENTS[code].label,
        description: EMAIL_EVENTS[code].description,
        placeholders: [...placeholdersFor(code)],
      })),
      languages: [...EMAIL_LANGUAGES],
      statuses: [...TEMPLATE_STATUSES],
      saveStatuses: [...SAVE_STATUSES],
      limits: {
        templateName: TEMPLATE_LIMITS.name,
        subject: TEMPLATE_LIMITS.subject,
        htmlBody: TEMPLATE_LIMITS.htmlBody,
        textBody: TEMPLATE_LIMITS.textBody,
      },
    };
  }

  async list(principal: Principal, query: ListTemplatesQuery) {
    const organizationId = this.organizationOf(principal);
    const { rows, total } = await this.repository().list(
      organizationId,
      { q: query.q, eventType: query.eventType, language: query.language, status: query.status },
      query.sort,
      toLimitOffset(query),
    );
    return { items: rows.map(toSummary), pagination: buildPageMeta(query, total) };
  }

  async get(principal: Principal, templateId: string): Promise<TemplateDto> {
    return this.load(this.organizationOf(principal), templateId);
  }

  private async load(organizationId: string, templateId: string): Promise<TemplateDto> {
    const repository = this.repository();
    const summary = await repository.findSummary(organizationId, templateId);
    const latest = summary ? await repository.latestVersion(templateId) : undefined;
    if (!summary || !latest) throw AppError.notFound('email template');
    const known = isEmailEventType(summary.event_type);
    return {
      ...toSummary(summary),
      htmlBody: latest.html_body,
      textBody: latest.text_body,
      updatedBy: person(latest.updated_by, latest.updated_by_name),
      validation: known
        ? validateTemplateContent(summary.event_type as EmailEventType, contentOf(latest))
        : {
            valid: false,
            usedPlaceholders: [],
            unsupportedPlaceholders: [],
            invalidPlaceholders: [],
            missingRequiredPlaceholders: [],
          },
      placeholders: known ? [...placeholdersFor(summary.event_type as EmailEventType)] : [],
    };
  }

  async create(principal: Principal, body: CreateTemplateBody): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    this.assertSafeHtml(body.htmlBody);
    let templateId: string;
    try {
      templateId = await withTransaction(this.deps.db, async (trx) => {
        const repository = this.repository(trx);
        const id = await repository.insertTemplate({
          organizationId,
          name: body.templateName,
          eventType: body.eventType,
          language: body.language,
          userId: principal.userId,
        });
        await repository.insertVersion({
          templateId: id,
          version: 1,
          subject: body.subject,
          htmlBody: body.htmlBody,
          textBody: body.textBody,
          status: body.status,
          userId: principal.userId,
        });
        return id;
      });
    } catch (error: unknown) {
      if (uniqueViolationConstraint(error) === 'uq_email_templates_event_language') {
        throw new AppError('EMAIL_TEMPLATE_EXISTS');
      }
      throw error;
    }
    await this.deps.audit.record({
      action: 'email-templates.template.created',
      outcome: 'success',
      resource: { type: 'email-template', id: templateId },
      tenant: { organizationId },
      metadata: {
        eventType: body.eventType,
        language: body.language,
        version: 1,
        status: body.status,
      },
    });
    return this.load(organizationId, templateId);
  }

  async update(
    principal: Principal,
    templateId: string,
    body: UpdateTemplateBody,
  ): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    this.assertSafeHtml(body.htmlBody);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      const template = await repository.lock(organizationId, templateId);
      const latest = template ? await repository.latestVersion(templateId) : undefined;
      if (!template || !latest) throw AppError.notFound('email template');
      if (body.baseVersion !== undefined && body.baseVersion !== latest.version) {
        throw AppError.conflict(
          'This template was changed by someone else. Reload it and apply your changes again.',
        );
      }
      const sameContent =
        latest.subject === body.subject &&
        latest.html_body === body.htmlBody &&
        latest.text_body === body.textBody;
      const renamed = template.name !== body.templateName;
      // A draft is edited in place; anything that was ever final gets a successor instead.
      const editable = latest.status === 'DRAFT';
      const statusChange = editable && body.status !== latest.status;
      if (sameContent && !renamed && !statusChange) {
        return { changed: false as const, version: latest.version, created: false };
      }
      let version = latest.version;
      let created = false;
      if (editable) {
        await repository.updateDraft(latest.id, {
          subject: body.subject,
          htmlBody: body.htmlBody,
          textBody: body.textBody,
          status: body.status,
          userId: principal.userId,
        });
      } else if (!sameContent) {
        version = latest.version + 1;
        created = true;
        await repository.insertVersion({
          templateId,
          version,
          subject: body.subject,
          htmlBody: body.htmlBody,
          textBody: body.textBody,
          status: body.status,
          userId: principal.userId,
        });
      }
      await repository.touchTemplate(templateId, {
        name: body.templateName,
        userId: principal.userId,
      });
      return { changed: true as const, version, created, renamed };
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action: outcome.created
          ? 'email-templates.version.created'
          : 'email-templates.template.updated',
        outcome: 'success',
        resource: { type: 'email-template', id: templateId },
        tenant: { organizationId },
        metadata: { version: outcome.version, status: body.status, renamed: outcome.renamed },
      });
    }
    return this.load(organizationId, templateId);
  }

  /**
   * Activates a version (the latest unless one is named) or deactivates the active one.
   * Activation runs the placeholder validation first and answers 422 `EMAIL_TEMPLATE_INVALID`
   * with one detail per problem. Repeating a change that already happened is a no-op.
   */
  async changeStatus(
    principal: Principal,
    templateId: string,
    body: ChangeStatusBody,
  ): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      const template = await repository.lock(organizationId, templateId);
      if (!template) throw AppError.notFound('email template');

      if (body.status === 'INACTIVE') {
        const deactivated = await repository.deactivateActive(templateId, principal.userId, now);
        if (deactivated === null) {
          const latest = await repository.latestVersion(templateId);
          // Already inactive: nothing to do. A draft was never active, so say so.
          if (latest?.status === 'INACTIVE') return null;
          throw AppError.conflict('This template has no active version to deactivate.');
        }
        return { action: 'deactivated' as const, version: deactivated, replaced: null };
      }

      const target =
        body.version === undefined
          ? await repository.latestVersion(templateId)
          : await repository.version(templateId, body.version);
      if (!target) throw AppError.notFound('email template version');
      if (target.status === 'ACTIVE') return null;
      const validation = validateTemplateContent(this.eventOf(template), contentOf(target));
      if (!validation.valid) {
        throw new AppError('EMAIL_TEMPLATE_INVALID', {
          details: validationIssues(validation).map((issue) => ({ field: 'template', issue })),
        });
      }
      const replaced = await repository.deactivateActive(templateId, principal.userId, now);
      await repository.activate(target.id, principal.userId, now);
      return { action: 'activated' as const, version: target.version, replaced };
    });
    if (outcome) {
      await this.deps.audit.record({
        action: `email-templates.template.${outcome.action}`,
        outcome: 'success',
        resource: { type: 'email-template', id: templateId },
        tenant: { organizationId },
        metadata: { version: outcome.version, replacedVersion: outcome.replaced },
      });
    }
    return this.load(organizationId, templateId);
  }

  async versions(principal: Principal, templateId: string): Promise<VersionSummaryDto[]> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    if (!(await repository.findSummary(organizationId, templateId))) {
      throw AppError.notFound('email template');
    }
    return (await repository.versions(templateId)).map(toVersionSummary);
  }

  async getVersion(principal: Principal, templateId: string, version: number): Promise<VersionDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const summary = await repository.findSummary(organizationId, templateId);
    const row = summary ? await repository.version(templateId, version) : undefined;
    if (!summary || !row) throw AppError.notFound('email template version');
    return {
      ...toVersionSummary(row),
      htmlBody: row.html_body,
      textBody: row.text_body,
      validation: validateTemplateContent(this.eventOf(summary), contentOf(row)),
    };
  }

  private render(
    eventType: EmailEventType,
    content: TemplateContent,
    sampleData: Readonly<Record<string, unknown>> | undefined,
    version: number | null,
  ): PreviewDto {
    const data = previewData(eventType, sampleData);
    const rendered = renderEmail(content, data, previewMissingMarker);
    return {
      version,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      sampleData: data,
      unresolvedPlaceholders: rendered.unresolvedPlaceholders,
      validation: validateTemplateContent(eventType, content),
    };
  }

  /** Renders content that is not saved yet (the create form). Nothing is stored. */
  previewDraft(principal: Principal, body: PreviewDraftBody): PreviewDto {
    this.organizationOf(principal);
    return this.render(body.eventType, body, body.sampleData, null);
  }

  /** Renders a saved version, or unsaved edits of this template when `content` is sent. */
  async preview(
    principal: Principal,
    templateId: string,
    body: PreviewTemplateBody,
  ): Promise<PreviewDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const summary = await repository.findSummary(organizationId, templateId);
    if (!summary) throw AppError.notFound('email template');
    const eventType = this.eventOf(summary);
    if (body.content) return this.render(eventType, body.content, body.sampleData, null);
    const row =
      body.version === undefined
        ? await repository.latestVersion(templateId)
        : await repository.version(templateId, body.version);
    if (!row) throw AppError.notFound('email template version');
    return this.render(eventType, contentOf(row), body.sampleData, row.version);
  }

  /**
   * Sends a test email with sample data to the address the admin typed. The subject and both
   * bodies are marked as a test. Nothing is written to the notification history and no business
   * event is published. A repeated `requestId` sends nothing new.
   */
  async sendTest(
    principal: Principal,
    templateId: string,
    body: SendTestBody,
  ): Promise<TestResultDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const summary = await repository.findSummary(organizationId, templateId);
    if (!summary) throw AppError.notFound('email template');
    const eventType = this.eventOf(summary);
    const row =
      body.version === undefined
        ? await repository.latestVersion(templateId)
        : await repository.version(templateId, body.version);
    if (!row) throw AppError.notFound('email template version');

    const email = markAsTest(
      renderEmail(contentOf(row), previewData(eventType, body.sampleData), previewMissingMarker),
    );
    const result = (replayed: boolean): TestResultDto => ({
      status: 'SENT',
      recipientEmail: body.recipientEmail,
      subject: email.subject,
      version: row.version,
      sentAt: this.now().toISOString(),
      replayed,
    });
    const claimKey = `${principal.userId}:${body.requestId}`;
    const claim = await this.deps.idempotency.claim(
      'email-template-test',
      claimKey,
      TEST_REQUEST_TTL_SECONDS,
    );
    if (claim === 'duplicate') return result(true);

    const audit = (outcome: 'success' | 'failure') =>
      this.deps.audit.record({
        action: 'email-templates.test-email.sent',
        outcome,
        resource: { type: 'email-template', id: templateId },
        tenant: { organizationId },
        metadata: { version: row.version, recipient: maskEmail(body.recipientEmail) },
      });
    try {
      await this.deps.email.send({
        to: [body.recipientEmail],
        subject: email.subject,
        text: email.text,
        html: email.html,
        template: `test:${eventType}`,
        idempotencyKey: `email-template-test:${claimKey}`,
      });
    } catch (error: unknown) {
      // The admin may try again with the same request.
      await this.deps.idempotency.release('email-template-test', claimKey);
      await audit('failure');
      throw error;
    }
    await audit('success');
    return result(false);
  }
}
