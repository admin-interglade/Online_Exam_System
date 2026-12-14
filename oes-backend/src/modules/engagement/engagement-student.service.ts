import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { ReattemptEligibility } from '../reattempt/index.js';
import { isInAppLink } from '../student-notifications/index.js';
import { visibleMaterialsByIds } from '../study-materials/index.js';

import {
  type CampaignRow,
  EngagementRepository,
  type PreferencesRow,
  type StudentNotificationRow,
} from './engagement.repository.js';
import {
  anchorInstant,
  channelAllowed,
  cleanMetadata,
  dayInZone,
  daysUntil,
  DEFAULT_ENGAGEMENT_PREFERENCES,
  dueDay,
  type EngagementPreferences,
  eventSubjectKey,
  isClientEventType,
  NO_RECENT_ACTIVITY_DAYS,
  offsetToSend,
  sentOffsets,
} from './engagement.rules.js';
import { needsReattempt } from './engagement.runner.js';
import type {
  EventBody,
  PreferencesDto,
  ReminderDto,
  StudentNotificationDto,
  StudentNotificationsQuery,
} from './engagement.schemas.js';

export interface EngagementStudentDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly now?: () => Date;
}

function toDto(row: StudentNotificationRow): StudentNotificationDto {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    channel: row.channel,
    title: row.title ?? '',
    message: row.message ?? '',
    // Defence in depth: the notification table already refuses external links.
    link: row.link !== null && isInAppLink(row.link) ? row.link : null,
    status: row.status,
    receivedAt: row.queued_at.toISOString(),
    openedAt: row.opened_at?.toISOString() ?? null,
  };
}

function toPreferences(row: PreferencesRow | undefined): EngagementPreferences {
  if (!row) return DEFAULT_ENGAGEMENT_PREFERENCES;
  return {
    email: row.email,
    sms: row.sms,
    promotional: row.promotional,
    inApp: row.in_app_engagement,
  };
}

/**
 * The signed-in student's side of the engagement campaigns. The student is always the session's
 * user: no request field chooses whose data is read, and another student's id is a 404.
 */
export class EngagementStudentService {
  constructor(private readonly deps: EngagementStudentDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  // --- notification centre -----------------------------------------------------------------------

  async notifications(principal: Principal, query: StudentNotificationsQuery) {
    const { limit, offset } = toLimitOffset(query);
    const { rows, total, unread } = await new EngagementRepository(
      this.deps.db,
    ).studentNotifications(principal.userId, { unreadOnly: query.unread, limit, offset });
    return {
      items: rows.map(toDto),
      pagination: buildPageMeta(query, total),
      unreadCount: unread,
    };
  }

  /** Marks the notification opened (idempotent), records the event and says where to go. */
  async open(principal: Principal, id: string): Promise<{ link: string | null }> {
    const now = this.now();
    return withTransaction(this.deps.db, async (trx) => {
      const repository = new EngagementRepository(trx);
      const row = await repository.ownNotification(principal.userId, id);
      if (!row) throw new AppError('ENGAGEMENT_NOTIFICATION_NOT_FOUND');
      await repository.markOpened(row.id, row.provider_ref_id, principal.userId, now);
      await repository.insertEvent({
        organizationId: row.organization_id,
        studentId: principal.userId,
        campaignId: row.campaign_id,
        notificationId: row.id,
        eventType: 'NOTIFICATION_OPENED',
        materialId: null,
        practiceTestId: null,
        examId: null,
        source: 'SERVER',
        metadata: {},
        subjectKey: eventSubjectKey({ notificationId: row.id }),
        at: now,
      });
      return { link: row.link !== null && isInAppLink(row.link) ? row.link : null };
    });
  }

  // --- events ------------------------------------------------------------------------------------------

  /**
   * Records an activity the client reports. Only the client-reportable types are accepted, and the
   * campaign, notification and material must belong to something the student really received
   * (and may see). A repeat within the same minute is dropped.
   */
  async recordEvent(principal: Principal, body: EventBody): Promise<void> {
    if (!isClientEventType(body.eventType)) {
      throw new AppError('ENGAGEMENT_EVENT_REJECTED', {
        details: [{ field: 'eventType', issue: 'This type cannot be reported by the client.' }],
      });
    }
    const repository = new EngagementRepository(this.deps.db);
    const student = await repository.findStudent(principal.userId);
    if (!student) throw new AppError('ENGAGEMENT_EVENT_REJECTED');

    let campaignId = body.campaignId ?? null;
    const notificationId = body.notificationId ?? null;
    const reject = (field: string, issue: string) =>
      new AppError('ENGAGEMENT_EVENT_REJECTED', { details: [{ field, issue }] });

    if (notificationId) {
      const received = await repository.receivedNotification(principal.userId, notificationId);
      if (!received) throw new AppError('ENGAGEMENT_NOTIFICATION_NOT_FOUND');
      if (campaignId && campaignId !== received.campaign_id) {
        throw reject('campaignId', 'The campaign does not match the notification.');
      }
      campaignId = received.campaign_id;
    } else if (campaignId) {
      if (!(await repository.receivedCampaign(principal.userId, campaignId))) {
        throw new AppError('ENGAGEMENT_NOTIFICATION_NOT_FOUND');
      }
    }

    switch (body.eventType) {
      case 'NOTIFICATION_DISPLAYED':
      case 'NOTIFICATION_OPENED':
        if (!notificationId) throw reject('notificationId', 'Send the notification id.');
        break;
      case 'MATERIAL_VIEWED':
      case 'MATERIAL_DOWNLOADED': {
        if (!body.materialId) throw reject('materialId', 'Send the material id.');
        const visible = await visibleMaterialsByIds(this.deps.db, principal.userId, [
          body.materialId,
        ]);
        if (visible.length === 0) throw AppError.notFound('study material');
        if (!(await repository.receivedMaterial(principal.userId, body.materialId))) {
          throw new AppError('ENGAGEMENT_NOTIFICATION_NOT_FOUND');
        }
        break;
      }
      case 'PRACTICE_STARTED':
        if (!body.practiceTestId) throw reject('practiceTestId', 'Send the practice test id.');
        break;
    }

    await repository.insertEvent({
      organizationId: student.organization_id,
      studentId: principal.userId,
      campaignId,
      notificationId,
      eventType: body.eventType,
      materialId: body.materialId ?? null,
      practiceTestId: body.practiceTestId ?? null,
      examId: body.examId ?? null,
      source: 'CLIENT',
      metadata: cleanMetadata(body.metadata),
      subjectKey: eventSubjectKey(body),
      at: this.now(),
    });
  }

  // --- preferences -------------------------------------------------------------------------------------

  /**
   * The switches the student sees. SMS is shown as on only when the student opted in to optional
   * SMS (the SMS switch and the promotional opt-in), which is what decides whether campaign SMS
   * are sent.
   */
  async preferences(principal: Principal): Promise<PreferencesDto> {
    const row = await new EngagementRepository(this.deps.db).preferences(principal.userId);
    const preferences = toPreferences(row);
    return {
      email: preferences.email,
      sms: row ? preferences.sms && preferences.promotional : false,
      inApp: preferences.inApp,
    };
  }

  async savePreferences(principal: Principal, body: PreferencesDto): Promise<PreferencesDto> {
    const repository = new EngagementRepository(this.deps.db);
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.notFound('student');
    // The SMS switch is the student's consent for optional SMS, so it sets both flags.
    await repository.savePreferences(principal.userId, student.organization_id, {
      email: body.email,
      sms: body.sms,
      promotional: body.sms,
      inApp: body.inApp,
    });
    await this.deps.audit.record({
      action: 'engagement.preferences.updated',
      outcome: 'success',
      resource: { type: 'notification-preferences', id: principal.userId },
      tenant: { organizationId: student.organization_id },
      metadata: { email: body.email, sms: body.sms, inApp: body.inApp },
    });
    return { email: body.email, sms: body.sms, inApp: body.inApp };
  }

  // --- reminders -----------------------------------------------------------------------------------------

  /** The scheduled countdown reminders of the student's next eligible re-attempt cycle. */
  async reminders(principal: Principal): Promise<ReminderDto[]> {
    const now = this.now();
    const zone = this.deps.timeZone;
    const repository = new EngagementRepository(this.deps.db);
    const student = await repository.findStudent(principal.userId);
    if (!student) return [];
    const outlook = await new ReattemptEligibility({
      db: this.deps.db,
      timeZone: zone,
      now: () => now,
    }).upcomingCycles(principal.userId);
    const cycle = outlook.cycles[0];
    if (!outlook.eligible || !cycle) return [];

    const today = dayInZone(now, zone);
    const preferences = toPreferences(await repository.preferences(principal.userId));
    const reminders: ReminderDto[] = [];

    for (const campaign of await repository.activeUpcomingCampaigns(student.organization_id)) {
      // Only campaigns that would reach this student: their audience and dates.
      if (campaign.start_date > today || campaign.end_date < today) continue;
      if (!needsReattempt(campaign)) continue;
      const [member] = await repository.audience(campaign, {
        limit: 1,
        studentId: student.user_id,
        ...(campaign.target.studentStatus === 'NO_RECENT_ACTIVITY'
          ? { inactiveSince: new Date(now.getTime() - NO_RECENT_ACTIVITY_DAYS * 86_400_000) }
          : {}),
      });
      if (!member) continue;

      const offsets = campaign.trigger_config.daysBefore ?? [];
      const anchorDay = dayInZone(
        anchorInstant(campaign.trigger_config.anchor ?? 'REGISTRATION_DEADLINE', cycle),
        zone,
      );
      const sent = sentOffsets(
        await repository.subjectKeys(campaign.id, student.user_id),
        cycle.examId,
      );
      const pending = offsetToSend(
        offsets,
        daysUntil(
          anchorInstant(campaign.trigger_config.anchor ?? 'REGISTRATION_DEADLINE', cycle),
          now,
          zone,
        ),
        sent,
      );
      const channels = campaign.channels.filter((channel) => channelAllowed(channel, preferences));
      for (const offset of offsets) {
        const dueOn = dueDay(anchorDay, offset);
        reminders.push({
          campaignId: campaign.id,
          campaignName: campaign.name,
          dueOn,
          daysBefore: offset,
          channels,
          status: reminderStatus({
            sent: sent.has(offset),
            dueOn,
            today,
            pending: pending === offset,
            channels: channels.length,
            campaign,
          }),
        });
      }
    }
    return reminders.sort(
      (a, b) =>
        a.dueOn.localeCompare(b.dueOn) ||
        a.campaignName.localeCompare(b.campaignName) ||
        b.daysBefore - a.daysBefore,
    );
  }
}

function reminderStatus(input: {
  sent: boolean;
  dueOn: string;
  today: string;
  pending: boolean;
  channels: number;
  campaign: Pick<CampaignRow, 'end_date'>;
}): ReminderDto['status'] {
  if (input.sent) return 'SENT';
  // Nothing will go out: every channel is switched off, or the campaign ends before the day.
  if (input.channels === 0 || input.dueOn > input.campaign.end_date) return 'SKIPPED';
  if (input.dueOn >= input.today) return 'SCHEDULED';
  // Already past: the latest missed one is still sent by the next sweep, older ones are not.
  return input.pending ? 'SCHEDULED' : 'SKIPPED';
}
