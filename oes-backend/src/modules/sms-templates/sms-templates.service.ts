import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { EMAIL_LANGUAGES, emailLanguageLabel } from '../email-templates/index.js';

import {
  isMessageEventType,
  MESSAGE_EVENT_TYPES,
  MESSAGE_EVENTS,
  messageEventLabel,
  type MessageEventType,
  messagePlaceholders,
} from './message-events.catalog.js';
import {
  SmsTemplatesRepository,
  type SmsTemplateSummaryRow,
  type SmsVersionWithPeopleRow,
} from './sms-templates.repository.js';
import {
  previewData,
  previewMissingMarker,
  renderSms,
  SAVE_STATUSES,
  SMS_TEMPLATE_LIMITS,
  smsMetrics,
  type SmsTemplateContent,
  TEMPLATE_STATUSES,
  validateSmsTemplate,
  validationIssues,
} from './sms-templates.rules.js';
import type {
  ChangeStatusBody,
  CreateTemplateBody,
  ListTemplatesQuery,
  PreviewDraftBody,
  PreviewDto,
  PreviewTemplateBody,
  TemplateDto,
  TemplateSummaryDto,
  UpdateTemplateBody,
  VersionSummaryDto,
} from './sms-templates.schemas.js';

export interface SmsTemplatesDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  /** A DLT template ID is mandatory before activation. */
  readonly dltRequired: boolean;
  readonly now?: () => Date;
}

const person = (id: string | null, name: string | null) => (id ? { id, name } : null);

function toSummary(row: SmsTemplateSummaryRow): TemplateSummaryDto {
  return {
    id: row.id,
    templateName: row.name,
    eventType: row.event_type,
    eventLabel: messageEventLabel(row.event_type),
    language: row.language,
    languageLabel: emailLanguageLabel(row.language),
    version: row.version,
    templateText: row.body,
    dltTemplateId: row.dlt_template_id,
    status: row.status,
    latestVersionStatus: row.latest_status,
    activeVersion: row.active_version,
    createdBy: person(row.created_by, row.created_by_name),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const contentOf = (row: {
  body: string;
  dlt_template_id: string | null;
  dlt_approved_text: string | null;
}): SmsTemplateContent => ({
  templateText: row.body,
  dltTemplateId: row.dlt_template_id,
  dltApprovedText: row.dlt_approved_text,
});

function toVersionSummary(row: SmsVersionWithPeopleRow): VersionSummaryDto {
  return {
    version: row.version,
    templateText: row.body,
    dltTemplateId: row.dlt_template_id,
    status: row.status,
    isActive: row.status === 'ACTIVE',
    createdBy: person(row.created_by, row.created_by_name),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    activatedAt: row.activated_at?.toISOString() ?? null,
  };
}

/**
 * SMS template management for Portal Admins. The rules are those of email templates: one
 * template per organization, event type and language; content in numbered versions; a DRAFT is
 * edited in place and anything that was ever final gets a successor; only the status endpoint
 * activates, after the placeholder and DLT checks pass. A queued SMS keeps its version.
 */
export class SmsTemplatesService {
  constructor(private readonly deps: SmsTemplatesDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository(db: ConstructorParameters<typeof SmsTemplatesRepository>[0] = this.deps.db) {
    return new SmsTemplatesRepository(db);
  }

  /** Templates are organization-wide: a school-scoped session never manages them. */
  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private eventOf(row: { event_type: string }): MessageEventType {
    if (!isMessageEventType(row.event_type)) {
      throw AppError.conflict(
        'This template belongs to an event type that is no longer supported.',
      );
    }
    return row.event_type;
  }

  private validate(eventType: MessageEventType, content: SmsTemplateContent) {
    return validateSmsTemplate(eventType, content, this.deps.dltRequired);
  }

  options() {
    return {
      eventTypes: MESSAGE_EVENT_TYPES.map((code) => ({
        code,
        label: MESSAGE_EVENTS[code].label,
        description: MESSAGE_EVENTS[code].description,
        mandatory: MESSAGE_EVENTS[code].mandatory,
        emailFallback: MESSAGE_EVENTS[code].emailFallback,
        placeholders: [...messagePlaceholders(code)],
      })),
      languages: [...EMAIL_LANGUAGES],
      statuses: [...TEMPLATE_STATUSES],
      saveStatuses: [...SAVE_STATUSES],
      dltRequired: this.deps.dltRequired,
      limits: {
        templateName: SMS_TEMPLATE_LIMITS.name,
        templateText: SMS_TEMPLATE_LIMITS.templateText,
        dltTemplateId: SMS_TEMPLATE_LIMITS.dltTemplateId,
        dltApprovedText: SMS_TEMPLATE_LIMITS.dltApprovedText,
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
    if (!summary || !latest) throw AppError.notFound('SMS template');
    const known = isMessageEventType(summary.event_type);
    return {
      ...toSummary(summary),
      dltApprovedText: latest.dlt_approved_text,
      updatedBy: person(latest.updated_by, latest.updated_by_name),
      validation: known
        ? this.validate(summary.event_type as MessageEventType, contentOf(latest))
        : {
            valid: false,
            ...smsMetrics(latest.body),
            usedPlaceholders: [],
            unsupportedPlaceholders: [],
            invalidPlaceholders: [],
            missingRequiredPlaceholders: [],
            dltValidation: { valid: false, message: 'This event type is no longer supported.' },
          },
      placeholders: known ? [...messagePlaceholders(summary.event_type as MessageEventType)] : [],
    };
  }

  async create(principal: Principal, body: CreateTemplateBody): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    let templateId: string;
    try {
      templateId = await withTransaction(this.deps.db, async (trx) => {
        const repository = this.repository(trx);
        const id = await repository.insertTemplate({
          organizationId,
          name: body.templateName ?? MESSAGE_EVENTS[body.eventType].label,
          eventType: body.eventType,
          language: body.language,
          userId: principal.userId,
        });
        await repository.insertVersion({
          templateId: id,
          version: 1,
          body: body.templateText,
          dltTemplateId: body.dltTemplateId,
          dltApprovedText: body.dltApprovedText,
          status: body.status,
          userId: principal.userId,
        });
        return id;
      });
    } catch (error: unknown) {
      if (uniqueViolationConstraint(error) === 'uq_sms_templates_event_language') {
        throw new AppError('SMS_TEMPLATE_EXISTS');
      }
      throw error;
    }
    await this.deps.audit.record({
      action: 'sms-templates.template.created',
      outcome: 'success',
      resource: { type: 'sms-template', id: templateId },
      tenant: { organizationId },
      metadata: {
        eventType: body.eventType,
        language: body.language,
        version: 1,
        status: body.status,
        dltTemplateId: body.dltTemplateId,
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
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      const template = await repository.lock(organizationId, templateId);
      const latest = template ? await repository.latestVersion(templateId) : undefined;
      if (!template || !latest) throw AppError.notFound('SMS template');
      if (body.baseVersion !== undefined && body.baseVersion !== latest.version) {
        throw AppError.conflict(
          'This template was changed by someone else. Reload it and apply your changes again.',
        );
      }
      const name = body.templateName ?? template.name;
      const sameContent =
        latest.body === body.templateText &&
        latest.dlt_template_id === body.dltTemplateId &&
        latest.dlt_approved_text === body.dltApprovedText;
      const renamed = template.name !== name;
      // A draft is edited in place; anything that was ever final gets a successor instead.
      const editable = latest.status === 'DRAFT';
      const statusChange = editable && body.status !== latest.status;
      if (sameContent && !renamed && !statusChange) {
        return { changed: false as const, version: latest.version, created: false };
      }
      const values = {
        body: body.templateText,
        dltTemplateId: body.dltTemplateId,
        dltApprovedText: body.dltApprovedText,
        status: body.status,
        userId: principal.userId,
      };
      let version = latest.version;
      let created = false;
      if (editable) {
        await repository.updateDraft(latest.id, values);
      } else if (!sameContent) {
        version = latest.version + 1;
        created = true;
        await repository.insertVersion({ ...values, templateId, version });
      }
      await repository.touchTemplate(templateId, { name, userId: principal.userId });
      return { changed: true as const, version, created, renamed };
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action: outcome.created
          ? 'sms-templates.version.created'
          : 'sms-templates.template.updated',
        outcome: 'success',
        resource: { type: 'sms-template', id: templateId },
        tenant: { organizationId },
        metadata: {
          version: outcome.version,
          status: body.status,
          renamed: outcome.renamed,
          dltTemplateId: body.dltTemplateId,
        },
      });
    }
    return this.load(organizationId, templateId);
  }

  /**
   * Activates a version (the latest unless one is named) or deactivates the active one.
   * Activation runs the placeholder and DLT checks first and answers 422 `SMS_TEMPLATE_INVALID`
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
      if (!template) throw AppError.notFound('SMS template');

      if (body.status === 'INACTIVE') {
        const deactivated = await repository.deactivateActive(templateId, principal.userId, now);
        if (deactivated === null) {
          const latest = await repository.latestVersion(templateId);
          if (latest?.status === 'INACTIVE') return null;
          throw AppError.conflict('This template has no active version to deactivate.');
        }
        return { action: 'deactivated' as const, version: deactivated, replaced: null };
      }

      const target =
        body.version === undefined
          ? await repository.latestVersion(templateId)
          : await repository.version(templateId, body.version);
      if (!target) throw AppError.notFound('SMS template version');
      if (target.status === 'ACTIVE') return null;
      const validation = this.validate(this.eventOf(template), contentOf(target));
      if (!validation.valid) {
        throw new AppError('SMS_TEMPLATE_INVALID', {
          details: validationIssues(validation).map((issue) => ({ field: 'template', issue })),
        });
      }
      const replaced = await repository.deactivateActive(templateId, principal.userId, now);
      await repository.activate(target.id, principal.userId, now);
      return { action: 'activated' as const, version: target.version, replaced };
    });
    if (outcome) {
      await this.deps.audit.record({
        action: `sms-templates.template.${outcome.action}`,
        outcome: 'success',
        resource: { type: 'sms-template', id: templateId },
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
      throw AppError.notFound('SMS template');
    }
    return (await repository.versions(templateId)).map(toVersionSummary);
  }

  private render(
    eventType: MessageEventType,
    content: SmsTemplateContent,
    sampleData: Readonly<Record<string, unknown>> | undefined,
    version: number | null,
  ): PreviewDto {
    const data = previewData(eventType, sampleData);
    const rendered = renderSms(content.templateText, data, previewMissingMarker);
    return {
      version,
      text: rendered.text,
      ...smsMetrics(rendered.text),
      sampleData: data,
      unresolvedPlaceholders: rendered.unresolvedPlaceholders,
      validation: this.validate(eventType, content),
    };
  }

  /** Validates and renders content that is not saved yet. Nothing is stored. */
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
    if (!summary) throw AppError.notFound('SMS template');
    const eventType = this.eventOf(summary);
    if (body.content) return this.render(eventType, body.content, body.sampleData, null);
    const row =
      body.version === undefined
        ? await repository.latestVersion(templateId)
        : await repository.version(templateId, body.version);
    if (!row) throw AppError.notFound('SMS template version');
    return this.render(eventType, contentOf(row), body.sampleData, row.version);
  }
}
