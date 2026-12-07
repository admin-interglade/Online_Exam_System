import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { WhatsAppTemplateInfo } from '../../integrations/whatsapp/whatsapp-provider.js';

import { DEFAULT_PREFERENCES, type Preferences } from './message-notifications.rules.js';
import type {
  ChannelSettingsRow,
  PreferencesRow,
  WhatsAppTemplateRow,
} from './message-notifications.tables.js';

export interface ChannelSettings {
  readonly smsEnabled: boolean;
  readonly smsSenderId: string | null;
  readonly dltEntityId: string | null;
  readonly whatsappEnabled: boolean;
  readonly lastWebhookAt: Date | null;
  readonly lastWebhookProvider: string | null;
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
  readonly updatedByName: string | null;
}

const NO_SETTINGS: ChannelSettings = {
  smsEnabled: false,
  smsSenderId: null,
  dltEntityId: null,
  whatsappEnabled: false,
  lastWebhookAt: null,
  lastWebhookProvider: null,
  updatedAt: null,
  updatedBy: null,
  updatedByName: null,
};

/** Channel configuration, student preferences and the copy of the provider's WhatsApp templates. */
export class NotificationSettingsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- channels -----------------------------------------------------------------------------

  /** An organization without a row has every channel switched off. */
  async channelSettings(organizationId: string): Promise<ChannelSettings> {
    const row = await this.db
      .selectFrom('notification_channel_settings as s')
      .leftJoin('users as u', 'u.id', 's.updated_by')
      .selectAll('s')
      .select(sql<string | null>`coalesce(u.display_name, u.email)`.as('updated_by_name'))
      .where('s.organization_id', '=', organizationId)
      .executeTakeFirst();
    if (!row) return NO_SETTINGS;
    return {
      smsEnabled: row.sms_enabled,
      smsSenderId: row.sms_sender_id,
      dltEntityId: row.dlt_entity_id,
      whatsappEnabled: row.whatsapp_enabled,
      lastWebhookAt: row.last_webhook_at,
      lastWebhookProvider: row.last_webhook_provider,
      // A row created only by a callback was never changed by a person.
      updatedAt: row.updated_by ? row.updated_at : null,
      updatedBy: row.updated_by,
      updatedByName: row.updated_by_name,
    };
  }

  async saveChannelSettings(
    organizationId: string,
    values: Pick<
      ChannelSettingsRow,
      'sms_enabled' | 'sms_sender_id' | 'dlt_entity_id' | 'whatsapp_enabled'
    >,
    userId: string,
  ): Promise<void> {
    await this.db
      .insertInto('notification_channel_settings')
      .values({
        organization_id: organizationId,
        ...values,
        created_by: userId,
        updated_by: userId,
      })
      .onConflict((conflict) =>
        conflict.column('organization_id').doUpdateSet({ ...values, updated_by: userId }),
      )
      .execute();
  }

  // --- preferences --------------------------------------------------------------------------

  preferencesRow(userId: string): Promise<PreferencesRow | undefined> {
    return this.db
      .selectFrom('notification_preferences')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();
  }

  async preferences(userId: string): Promise<Preferences> {
    const row = await this.preferencesRow(userId);
    return row
      ? { sms: row.sms, whatsapp: row.whatsapp, email: row.email, promotional: row.promotional }
      : DEFAULT_PREFERENCES;
  }

  async savePreferences(
    userId: string,
    organizationId: string,
    preferences: Preferences,
  ): Promise<PreferencesRow> {
    return this.db
      .insertInto('notification_preferences')
      .values({ user_id: userId, organization_id: organizationId, ...preferences })
      .onConflict((conflict) => conflict.column('user_id').doUpdateSet({ ...preferences }))
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  // --- WhatsApp templates -------------------------------------------------------------------

  whatsappTemplates(organizationId: string): Promise<WhatsAppTemplateRow[]> {
    return this.db
      .selectFrom('whatsapp_templates')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .orderBy('provider_template_name')
      .orderBy('language')
      .execute();
  }

  whatsappTemplate(organizationId: string, id: string, lock = false) {
    const query = this.db
      .selectFrom('whatsapp_templates')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('id', '=', id);
    return (lock ? query.forUpdate() : query).executeTakeFirst();
  }

  whatsappTemplateById(id: string): Promise<WhatsAppTemplateRow | undefined> {
    return this.db
      .selectFrom('whatsapp_templates')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
  }

  /** The template a new WhatsApp message of this event uses: active, approved, still listed. */
  findUsableWhatsappTemplate(
    organizationId: string,
    eventType: string,
    language: string,
  ): Promise<WhatsAppTemplateRow | undefined> {
    return this.db
      .selectFrom('whatsapp_templates')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('event_type', '=', eventType)
      .where('language', '=', language)
      .where('is_active', '=', true)
      .where('approval_status', '=', 'APPROVED')
      .where('listed_by_provider', '=', true)
      .executeTakeFirst();
  }

  /**
   * Writes the provider's list over the stored copy. The approval status, body and variable count
   * always come from the provider; the event mapping and the active switch are kept. A template
   * the provider no longer lists is marked and switched off, never deleted (messages refer to it).
   */
  async syncWhatsappTemplates(
    organizationId: string,
    provider: string,
    templates: readonly WhatsAppTemplateInfo[],
    now: Date,
  ): Promise<{ total: number; unlisted: number }> {
    for (const template of templates) {
      await this.db
        .insertInto('whatsapp_templates')
        .values({
          organization_id: organizationId,
          provider,
          provider_template_name: template.name,
          language: template.language,
          body: template.body,
          variable_count: template.variableCount,
          approval_status: template.approvalStatus,
          synced_at: now,
        })
        .onConflict((conflict) =>
          conflict
            .columns(['organization_id', 'provider', 'provider_template_name', 'language'])
            .doUpdateSet({
              body: template.body,
              variable_count: template.variableCount,
              approval_status: template.approvalStatus,
              listed_by_provider: true,
              synced_at: now,
            }),
        )
        .execute();
    }
    const unlisted = await this.db
      .updateTable('whatsapp_templates')
      .set({ listed_by_provider: false, is_active: false })
      .where('organization_id', '=', organizationId)
      .where('provider', '=', provider)
      .where('synced_at', '<', now)
      .where('listed_by_provider', '=', true)
      .executeTakeFirst();
    // A changed variable count makes a stored mapping wrong: such a template is switched off.
    await this.db
      .updateTable('whatsapp_templates')
      .set({ is_active: false })
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .where(sql<boolean>`jsonb_array_length(variables) <> variable_count`)
      .execute();
    return { total: templates.length, unlisted: Number(unlisted.numUpdatedRows) };
  }

  async mapWhatsappTemplate(
    id: string,
    values: { eventType: string | null; variables: string[]; isActive: boolean; userId: string },
  ): Promise<void> {
    await this.db
      .updateTable('whatsapp_templates')
      .set({
        event_type: values.eventType,
        variables: JSON.stringify(values.variables) as unknown as string[],
        is_active: values.isActive,
        updated_by: values.userId,
      })
      .where('id', '=', id)
      .execute();
  }

  /** Switches off the other active template of the same event and language, if any. */
  async deactivateOtherWhatsappTemplates(
    organizationId: string,
    eventType: string,
    language: string,
    exceptId: string,
  ): Promise<void> {
    await this.db
      .updateTable('whatsapp_templates')
      .set({ is_active: false })
      .where('organization_id', '=', organizationId)
      .where('event_type', '=', eventType)
      .where('language', '=', language)
      .where('is_active', '=', true)
      .where('id', '<>', exceptId)
      .execute();
  }

  async activeSmsTemplateCount(organizationId: string): Promise<number> {
    const row = await this.db
      .selectFrom('sms_templates as t')
      .innerJoin('sms_template_versions as v', 'v.template_id', 't.id')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('t.organization_id', '=', organizationId)
      .where('v.status', '=', 'ACTIVE')
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** The organization a user belongs to. Students carry no tenant in their session. */
  async organizationOfUser(userId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('users')
      .select('organization_id')
      .where('id', '=', userId)
      .executeTakeFirst();
    return row?.organization_id ?? null;
  }

  /** The email address and name of a user, for an email fallback. */
  userContact(userId: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'email', 'display_name', 'status'])
      .where('id', '=', userId)
      .executeTakeFirst();
  }
}
