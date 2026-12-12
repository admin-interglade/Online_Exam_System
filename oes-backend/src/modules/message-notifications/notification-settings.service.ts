import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { SmsProvider } from '../../integrations/sms/sms-provider.js';
import type { WhatsAppProvider } from '../../integrations/whatsapp/whatsapp-provider.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { emailLanguageLabel } from '../email-templates/index.js';
import {
  isMessageEventType,
  MESSAGE_EVENT_TYPES,
  MESSAGE_EVENTS,
  messageEventLabel,
  messagePlaceholders,
  MessageTemplatesPermissions,
} from '../sms-templates/index.js';

import { MessageNotificationsPermissions } from './message-notifications.permissions.js';
import type {
  ChannelSettingsBody,
  ChannelSettingsDto,
  PreferencesBody,
  PreferencesDto,
  WhatsappTemplateBody,
  WhatsappTemplateDto,
  WhatsappTemplateListDto,
} from './message-notifications.schemas.js';
import type { WhatsAppTemplateRow } from './message-notifications.tables.js';
import {
  type ChannelSettings,
  NotificationSettingsRepository,
} from './notification-settings.repository.js';

export interface NotificationSettingsDeps {
  readonly db: Kysely<Database>;
  readonly sms: SmsProvider;
  readonly whatsapp: WhatsAppProvider;
  readonly audit: Auditor;
  readonly dltRequired: boolean;
  readonly whatsappAvailable: boolean;
  readonly webhookConfigured: boolean;
  readonly now?: () => Date;
}

/** A callback older than this while the webhook is configured is shown as stale. */
const WEBHOOK_STALE_MS = 24 * 3_600_000;

const iso = (value: Date | null) => value?.toISOString() ?? null;

/**
 * Channel configuration, WhatsApp templates and student preferences.
 *
 * Provider credentials (API keys, secrets, the webhook secret) are deployment configuration.
 * Nothing here reads them into a response or accepts them in a request: an administrator sees the
 * provider's name and health, and manages only the switches, the sender ID and the DLT entity ID.
 */
export class NotificationSettingsService {
  constructor(private readonly deps: NotificationSettingsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new NotificationSettingsRepository(this.deps.db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private whatsappProvider(): string | null {
    return this.deps.whatsappAvailable ? (this.deps.whatsapp.name ?? 'whatsapp') : null;
  }

  // --- channels -----------------------------------------------------------------------------

  private dltStatus(settings: Pick<ChannelSettings, 'smsSenderId' | 'dltEntityId'>) {
    if (!this.deps.dltRequired) return 'NOT_REQUIRED' as const;
    return settings.smsSenderId && settings.dltEntityId
      ? ('CONFIGURED' as const)
      : ('INCOMPLETE' as const);
  }

  async channelSettings(principal: Principal): Promise<ChannelSettingsDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const [settings, smsTemplates, whatsappTemplates] = await Promise.all([
      repository.channelSettings(organizationId),
      repository.activeSmsTemplateCount(organizationId),
      repository.whatsappTemplates(organizationId),
    ]);
    const lastWebhook = settings.lastWebhookAt;
    const webhookStatus = !this.deps.webhookConfigured
      ? 'NOT_CONFIGURED'
      : !lastWebhook
        ? 'WAITING'
        : this.now().getTime() - lastWebhook.getTime() <= WEBHOOK_STALE_MS
          ? 'HEALTHY'
          : 'STALE';
    return {
      sms: {
        enabled: settings.smsEnabled,
        provider: this.deps.sms.name ?? 'sms',
        senderId: settings.smsSenderId,
        dltEntityId: settings.dltEntityId,
        dltRequired: this.deps.dltRequired,
        dltStatus: this.dltStatus(settings),
        activeTemplateCount: smsTemplates,
      },
      whatsapp: {
        available: this.deps.whatsappAvailable,
        enabled: this.deps.whatsappAvailable && settings.whatsappEnabled,
        provider: this.whatsappProvider(),
        approvedTemplateCount: whatsappTemplates.filter(
          (row) => row.approval_status === 'APPROVED' && row.listed_by_provider,
        ).length,
        activeTemplateCount: whatsappTemplates.filter((row) => row.is_active).length,
      },
      webhook: {
        status: webhookStatus,
        lastReceivedAt: iso(lastWebhook),
        lastProvider: settings.lastWebhookProvider,
      },
      updatedAt: iso(settings.updatedAt),
      updatedBy: settings.updatedByName,
      canManage: principal.permissions.includes(MessageNotificationsPermissions.MANAGE_CHANNELS),
    };
  }

  async updateChannelSettings(
    principal: Principal,
    body: ChannelSettingsBody,
  ): Promise<ChannelSettingsDto> {
    const organizationId = this.organizationOf(principal);
    if (body.whatsapp.enabled && !this.deps.whatsappAvailable) {
      throw new AppError('CHANNEL_UNAVAILABLE');
    }
    const next = { smsSenderId: body.sms.senderId, dltEntityId: body.sms.dltEntityId };
    if (body.sms.enabled && this.dltStatus(next) === 'INCOMPLETE') {
      throw AppError.validation(
        [
          ...(next.smsSenderId
            ? []
            : [{ field: 'body.sms.senderId', issue: 'Required to enable SMS' }]),
          ...(next.dltEntityId
            ? []
            : [{ field: 'body.sms.dltEntityId', issue: 'Required to enable SMS' }]),
        ],
        'SMS needs a sender ID and a DLT entity ID before it can be enabled.',
      );
    }
    const changed = await withTransaction(this.deps.db, async (trx) => {
      const repository = new NotificationSettingsRepository(trx);
      const before = await repository.channelSettings(organizationId);
      const fields = [
        before.smsEnabled !== body.sms.enabled ? 'sms.enabled' : null,
        before.smsSenderId !== body.sms.senderId ? 'sms.senderId' : null,
        before.dltEntityId !== body.sms.dltEntityId ? 'sms.dltEntityId' : null,
        before.whatsappEnabled !== body.whatsapp.enabled ? 'whatsapp.enabled' : null,
      ].filter((field): field is string => field !== null);
      if (fields.length === 0) return fields;
      await repository.saveChannelSettings(
        organizationId,
        {
          sms_enabled: body.sms.enabled,
          sms_sender_id: body.sms.senderId,
          dlt_entity_id: body.sms.dltEntityId,
          whatsapp_enabled: body.whatsapp.enabled,
        },
        principal.userId,
      );
      return fields;
    });
    if (changed.length > 0) {
      await this.deps.audit.record({
        action: 'notification-channels.settings.updated',
        outcome: 'success',
        resource: { type: 'notification-channel-settings', id: organizationId },
        tenant: { organizationId },
        metadata: {
          changed,
          smsEnabled: body.sms.enabled,
          whatsappEnabled: body.whatsapp.enabled,
        },
      });
    }
    return this.channelSettings(principal);
  }

  // --- WhatsApp templates -------------------------------------------------------------------

  private blockers(row: WhatsAppTemplateRow, eventType: string | null, variables: string[]) {
    const blockers: string[] = [];
    if (!row.listed_by_provider) blockers.push('The provider no longer lists this template.');
    if (row.approval_status !== 'APPROVED') {
      blockers.push('The provider has not approved this template.');
    }
    if (!eventType) blockers.push('Link the template to an event type.');
    else if (!isMessageEventType(eventType)) blockers.push('The event type is not supported.');
    else {
      const event = MESSAGE_EVENTS[eventType];
      const names = new Set(event.placeholders.map((placeholder) => placeholder.name));
      const unknown = variables.filter((name) => !names.has(name));
      if (unknown.length > 0) {
        blockers.push(`Not supplied by this event: ${unknown.join(', ')}.`);
      }
    }
    if (variables.length !== row.variable_count) {
      blockers.push(
        `The template has ${String(row.variable_count)} variable(s); ${String(variables.length)} mapped.`,
      );
    }
    return blockers;
  }

  private toTemplate(row: WhatsAppTemplateRow): WhatsappTemplateDto {
    return {
      templateId: row.id,
      templateName: row.provider_template_name,
      language: row.language,
      languageLabel: emailLanguageLabel(row.language),
      body: row.body,
      variableCount: row.variable_count,
      approvalStatus: row.approval_status,
      listedByProvider: row.listed_by_provider,
      eventType: row.event_type,
      eventLabel: row.event_type ? messageEventLabel(row.event_type) : null,
      variables: row.variables,
      isActive: row.is_active,
      activationBlockers: this.blockers(row, row.event_type, row.variables),
      syncedAt: row.synced_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async whatsappTemplates(principal: Principal): Promise<WhatsappTemplateListDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const [settings, rows] = await Promise.all([
      repository.channelSettings(organizationId),
      repository.whatsappTemplates(organizationId),
    ]);
    const lastSynced = rows.reduce<Date | null>(
      (latest, row) => (!latest || row.synced_at > latest ? row.synced_at : latest),
      null,
    );
    return {
      available: this.deps.whatsappAvailable,
      enabled: this.deps.whatsappAvailable && settings.whatsappEnabled,
      provider: this.whatsappProvider(),
      lastSyncedAt: iso(lastSynced),
      canManage: principal.permissions.includes(MessageTemplatesPermissions.MANAGE),
      // Without the integration the stored copy is not shown: it cannot be used or refreshed.
      templates: this.deps.whatsappAvailable ? rows.map((row) => this.toTemplate(row)) : [],
      eventTypes: MESSAGE_EVENT_TYPES.filter((code) => !MESSAGE_EVENTS[code].sensitive).map(
        (code) => ({
          code,
          label: MESSAGE_EVENTS[code].label,
          placeholders: messagePlaceholders(code).map((placeholder) => ({
            name: placeholder.name,
            description: placeholder.description,
            required: placeholder.required,
          })),
        }),
      ),
    };
  }

  /** Reads the provider's templates (name, text, approval status) into the stored copy. */
  async syncWhatsappTemplates(principal: Principal): Promise<WhatsappTemplateListDto> {
    const organizationId = this.organizationOf(principal);
    if (!this.deps.whatsappAvailable) throw new AppError('CHANNEL_UNAVAILABLE');
    const provider = this.deps.whatsapp.name ?? 'whatsapp';
    const templates = await this.deps.whatsapp.listTemplates();
    const result = await withTransaction(this.deps.db, (trx) =>
      new NotificationSettingsRepository(trx).syncWhatsappTemplates(
        organizationId,
        provider,
        templates,
        this.now(),
      ),
    );
    await this.deps.audit.record({
      action: 'whatsapp-templates.templates.synced',
      outcome: 'success',
      resource: { type: 'whatsapp-templates', id: organizationId },
      tenant: { organizationId },
      metadata: { provider, ...result },
    });
    return this.whatsappTemplates(principal);
  }

  /**
   * Links a template to an event, maps its variables and switches it on or off. The approval
   * status is not part of the request: only the provider sets it.
   */
  async updateWhatsappTemplate(
    principal: Principal,
    templateId: string,
    body: WhatsappTemplateBody,
  ): Promise<WhatsappTemplateDto> {
    const organizationId = this.organizationOf(principal);
    if (!this.deps.whatsappAvailable) throw new AppError('CHANNEL_UNAVAILABLE');
    if (body.eventType !== null) {
      if (!isMessageEventType(body.eventType)) {
        throw AppError.validation([{ field: 'body.eventType', issue: 'Unknown event type' }]);
      }
      // A one-time password is sent by SMS only; a WhatsApp template may not carry it.
      if (MESSAGE_EVENTS[body.eventType].sensitive) {
        throw AppError.validation([
          { field: 'body.eventType', issue: 'This event cannot be sent by WhatsApp' },
        ]);
      }
    }
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new NotificationSettingsRepository(trx);
      const row = await repository.whatsappTemplate(organizationId, templateId, true);
      if (!row) throw AppError.notFound('WhatsApp template');
      if (body.isActive) {
        const blockers = this.blockers(row, body.eventType, body.variables);
        if (blockers.length > 0) {
          throw AppError.validation(
            blockers.map((issue) => ({ field: 'body.isActive', issue })),
            'This template cannot be activated yet.',
          );
        }
        if (body.eventType) {
          await repository.deactivateOtherWhatsappTemplates(
            organizationId,
            body.eventType,
            row.language,
            row.id,
          );
        }
      }
      await repository.mapWhatsappTemplate(row.id, {
        eventType: body.eventType,
        variables: body.variables,
        isActive: body.isActive,
        userId: principal.userId,
      });
    });
    await this.deps.audit.record({
      action: 'whatsapp-templates.template.updated',
      outcome: 'success',
      resource: { type: 'whatsapp-template', id: templateId },
      tenant: { organizationId },
      metadata: { eventType: body.eventType, isActive: body.isActive },
    });
    const saved = await this.repository().whatsappTemplate(organizationId, templateId);
    if (!saved) throw AppError.notFound('WhatsApp template');
    return this.toTemplate(saved);
  }

  // --- student preferences ------------------------------------------------------------------

  private async ownOrganization(principal: Principal): Promise<string> {
    const organizationId =
      principal.tenant?.organizationId ??
      (await this.repository().organizationOfUser(principal.userId));
    if (!organizationId) throw AppError.forbidden(undefined, 'no-tenant-scope');
    return organizationId;
  }

  private async toPreferences(principal: Principal): Promise<PreferencesDto> {
    const organizationId = await this.ownOrganization(principal);
    const repository = this.repository();
    const [row, settings] = await Promise.all([
      repository.preferencesRow(principal.userId),
      repository.channelSettings(organizationId),
    ]);
    const preferences = await repository.preferences(principal.userId);
    const unavailable: ('SMS' | 'WHATSAPP')[] = [];
    if (!settings.smsEnabled) unavailable.push('SMS');
    if (!this.deps.whatsappAvailable || !settings.whatsappEnabled) unavailable.push('WHATSAPP');
    return {
      preferences: { ...preferences },
      mandatory: MESSAGE_EVENT_TYPES.filter((code) => MESSAGE_EVENTS[code].mandatory).map(
        (code) => ({
          code,
          label: MESSAGE_EVENTS[code].label,
          description: MESSAGE_EVENTS[code].description,
        }),
      ),
      unavailableChannels: unavailable,
      updatedAt: iso(row?.updated_at ?? null),
    };
  }

  /** The signed-in user's own preferences. No request field chooses whose they are. */
  preferences(principal: Principal): Promise<PreferencesDto> {
    return this.toPreferences(principal);
  }

  /**
   * Saves the four switches. Mandatory events are not switches: they are sent whatever is saved
   * here (enforced where messages are queued), so there is nothing to reject.
   */
  async updatePreferences(principal: Principal, body: PreferencesBody): Promise<PreferencesDto> {
    const organizationId = await this.ownOrganization(principal);
    await this.repository().savePreferences(principal.userId, organizationId, body);
    await this.deps.audit.record({
      action: 'notification-preferences.preferences.updated',
      outcome: 'success',
      resource: { type: 'notification-preferences', id: principal.userId },
      tenant: { organizationId },
      metadata: { ...body },
    });
    return this.toPreferences(principal);
  }
}
