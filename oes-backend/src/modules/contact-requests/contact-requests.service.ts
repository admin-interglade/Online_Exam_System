import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import { z } from 'zod';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { maskEmail } from '../../common/security/redaction.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { todayInTimeZone } from '../auth/index.js';
import { templateKey } from '../system-settings/index.js';

import { ContactRequestsRepository } from './contact-requests.repository.js';
import type {
  ContactRequestDto,
  CreateContactRequestBody,
  ListContactRequestsQuery,
  UpdateContactStatusBody,
} from './contact-requests.schemas.js';
import type { ContactRequestRow } from './contact-requests.tables.js';

/** `ENQ-20261029-0001`: date in the public time zone + a daily counter (4+ digits). */
export function formatReference(day: string, sequence: number): string {
  return `ENQ-${day.replace(/-/g, '')}-${String(sequence).padStart(4, '0')}`;
}

function toDto(row: ContactRequestRow): ContactRequestDto {
  return {
    id: row.id,
    referenceNo: row.reference_no,
    channel: row.channel,
    topic: row.topic,
    name: row.name,
    email: row.email,
    phone: row.phone,
    schoolName: row.school_name,
    message: row.message,
    preferredTime: row.preferred_time,
    status: row.status,
    handledBy: row.handled_by,
    handledAt: row.handled_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Contact and enquiry requests (OES-32). Visitors submit them (CAPTCHA-checked, rate-limited);
 * Portal and Organization Admins of the organization follow them up.
 */
export class ContactRequestsService {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly audit: Auditor;
      readonly integrations: Integrations;
      readonly config: AppConfig;
      readonly logger: Logger;
      /** Reads whether the enquiry alert is switched on (System Settings, ADR 0011). */
      readonly tenantSettings?: TenantSettingsProvider;
    },
  ) {}

  /**
   * Verifies the CAPTCHA with the provider first (nothing is saved for a failed check), then
   * saves the enquiry with a fresh reference number, then notifies the organization by email.
   * The token is never stored or logged. A failed email does not undo a saved enquiry.
   */
  async submit(
    body: CreateContactRequestBody,
    context: { readonly ip: string | null; readonly userId: string | null },
  ): Promise<{ referenceNo: string }> {
    const organizationId = this.deps.config.publicSite.organizationId;
    if (!organizationId) {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'Enquiries are not being accepted yet.',
      });
    }

    const human = await this.deps.integrations.captcha.verify({
      token: body.captcha_token,
      remoteIp: context.ip,
    });
    if (!human) throw new AppError('CAPTCHA_FAILED');

    const day = todayInTimeZone(new Date(), this.deps.config.publicSite.timeZone);
    const row = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ContactRequestsRepository(trx);
      const sequence = await repository.nextReference('contact-requests', day);
      return repository.create({
        organization_id: organizationId,
        reference_no: formatReference(day, sequence),
        user_id: context.userId,
        topic: body.enquiry_type,
        name: body.name,
        email: body.email,
        phone: body.phone,
        school_name: body.school ?? null,
        message: body.message,
        preferred_time: body.preferred_time ?? null,
        submitter_ip: context.ip,
        handled_by: null,
        handled_at: null,
      });
    });

    await this.deps.audit.record({
      action: 'contact-requests.request.created',
      outcome: 'success',
      resource: { type: 'contact-request', id: row.id },
      tenant: { organizationId },
      metadata: { referenceNo: row.reference_no, topic: row.topic },
    });
    await this.notify(row);
    return { referenceNo: row.reference_no };
  }

  private async notify(row: ContactRequestRow): Promise<void> {
    const recipients = this.deps.config.contact.notifyEmails;
    if (recipients.length === 0) return;
    const enabled = await this.deps.tenantSettings?.get(
      { organizationId: row.organization_id },
      templateKey('contact-request-received'),
      z.boolean(),
    );
    if (enabled === false) {
      this.deps.logger.info(
        { referenceNo: row.reference_no },
        'enquiry alert switched off; not sent',
      );
      return;
    }
    const topic = row.topic === 'SCHOOL' ? 'school' : 'student';
    try {
      await this.deps.integrations.email.send({
        to: recipients,
        subject: `New ${topic} enquiry ${row.reference_no}`,
        text: [
          `Reference: ${row.reference_no}`,
          `Type: ${row.topic}`,
          `Name: ${row.name}`,
          `Email: ${row.email}`,
          `Phone: ${row.phone}`,
          ...(row.school_name ? [`School: ${row.school_name}`] : []),
          ...(row.preferred_time ? [`Preferred time: ${row.preferred_time}`] : []),
          '',
          row.message,
        ].join('\n'),
        template: 'contact-request-received',
        idempotencyKey: `contact-request:${row.id}`,
      });
    } catch (error) {
      // The enquiry is saved and visible to admins; a missed email is logged for follow-up.
      this.deps.logger.error(
        { err: error, referenceNo: row.reference_no, to: recipients.map(maskEmail) },
        'failed to send enquiry notification',
      );
    }
  }

  async list(principal: Principal, query: ListContactRequestsQuery) {
    const page = { page: query.page, pageSize: query.limit ?? query.pageSize };
    const { rows, total } = await new ContactRequestsRepository(this.deps.db).list(
      requireTenant(principal),
      {
        ...(query.status ? { status: query.status } : {}),
        ...(query.topic ? { topic: query.topic } : {}),
        ...(query.channel ? { channel: query.channel } : {}),
      },
      toLimitOffset(page),
    );
    return { items: rows.map(toDto), pagination: buildPageMeta(page, total) };
  }

  async get(principal: Principal, id: string): Promise<ContactRequestDto> {
    const row = await new ContactRequestsRepository(this.deps.db).findById(
      requireTenant(principal),
      id,
    );
    if (!row) throw AppError.notFound('contact request');
    return toDto(row);
  }

  /** NEW → IN_PROGRESS / CLOSED, IN_PROGRESS ↔ CLOSED. Records who handled it and audits. */
  async updateStatus(principal: Principal, id: string, body: UpdateContactStatusBody) {
    const tenant = requireTenant(principal);
    const { before, after } = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ContactRequestsRepository(trx);
      const current = await repository.findForUpdate(tenant, id);
      if (!current) throw AppError.notFound('contact request');
      if (current.status === body.status) {
        throw AppError.conflict(`The request is already ${body.status}.`);
      }
      return {
        before: current,
        after: await repository.updateStatus(current.id, body.status, principal.userId),
      };
    });
    await this.deps.audit.record({
      action: 'contact-requests.request.status-changed',
      outcome: 'success',
      resource: { type: 'contact-request', id: after.id },
      tenant: { organizationId: after.organization_id },
      metadata: { referenceNo: after.reference_no, from: before.status, to: after.status },
    });
    return {
      id: after.id,
      referenceNo: after.reference_no,
      status: after.status,
      updatedAt: after.updated_at.toISOString(),
    };
  }
}
