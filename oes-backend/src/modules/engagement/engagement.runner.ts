import type { Kysely, Transaction } from 'kysely';
import type { Logger } from 'pino';

import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { getCorrelationId } from '../../observability/request-context.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { isEmailEventType } from '../email-templates/index.js';
import { MessageNotificationQueue } from '../message-notifications/index.js';
import { ReattemptEligibility } from '../reattempt/index.js';
import { isMessageEventType } from '../sms-templates/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';
import { visibleMaterialsByIds } from '../study-materials/index.js';

import {
  type AudienceStudent,
  type CampaignRow,
  EngagementRepository,
  type RunRow,
} from './engagement.repository.js';
import {
  anchorInstant,
  type Channel,
  channelAllowed,
  cycleSubjectKey,
  dayInZone,
  daysBetween,
  daysUntil,
  DEFAULT_ENGAGEMENT_PREFERENCES,
  FAILURE_REASONS,
  idempotencyKey,
  LIMITS,
  linkFor,
  materialSubjectKey,
  messageKey,
  NO_RECENT_ACTIVITY_DAYS,
  notificationCategoryFor,
  offsetToSend,
  periodStart,
  registrationOpenSubjectKey,
  reminderStepDue,
  sendBlocker,
  sentOffsets,
  sentSteps,
  stepSubjectKey,
} from './engagement.rules.js';

type Trx = Transaction<Database>;

/** Everything one run needs, resolved once. */
export interface RunnerDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly timeZone: string;
  /** Base of the student portal, for links in emails and SMS. */
  readonly publicBaseUrl: string;
  readonly smsMaxAttempts: number;
  readonly batchSize: number;
  readonly now?: () => Date;
}

export interface RunResult {
  readonly runId: string;
  readonly targetCount: number;
  readonly queuedCount: number;
  readonly skippedCount: number;
  readonly failedCount: number;
  readonly status: 'COMPLETED' | 'FAILED';
}

interface Counts {
  target: number;
  queued: number;
  skipped: number;
  failed: number;
}

interface Subject {
  readonly subjectKey: string;
  readonly materialId: string | null;
  readonly examId: string | null;
  readonly data: Record<string, string | number>;
}

interface MaterialCandidate {
  readonly id: string;
  readonly title: string;
  readonly publishedAt: Date;
}

interface RunContext {
  readonly runId: string;
  readonly now: Date;
  readonly today: string;
  readonly materials: readonly MaterialCandidate[];
}

/** A run that stopped early on a failure carries a fixed message, never the cause's text. */
const RUN_FAILED_MESSAGE = 'The campaign run failed. See the server log for the correlation id.';

/** A RUNNING row older than this is a run that died, and is closed as FAILED. */
const STALE_RUN_MS = 30 * 60_000;

/**
 * Runs one campaign: evaluates its audience in batches (never all students at once), re-checks
 * each student's eligibility in the same transaction as the notification rows, and hands the
 * messages to the existing email, SMS and in-app queues (nothing is sent from here).
 */
export class EngagementRunner {
  private readonly emails = new EmailNotificationQueue();
  private readonly messages = new MessageNotificationQueue();

  constructor(private readonly deps: RunnerDeps) {}

  now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /** Runs the campaign. Null when a run of it is already in progress. */
  async runCampaign(
    campaign: CampaignRow,
    kind: 'SCHEDULED' | 'MANUAL',
    options: { materialId?: string } = {},
  ): Promise<RunResult | null> {
    const repository = new EngagementRepository(this.deps.db);
    const now = this.now();
    await repository.failStaleRuns(new Date(now.getTime() - STALE_RUN_MS), now);
    const run = await repository.startRun(campaign.organization_id, campaign.id, kind, now);
    if (!run) return null;

    const counts: Counts = { target: 0, queued: 0, skipped: 0, failed: 0 };
    let status: 'COMPLETED' | 'FAILED' = 'COMPLETED';
    let error: string | null = null;
    try {
      await this.execute(campaign, run, counts, kind, options);
    } catch (cause: unknown) {
      status = 'FAILED';
      error = RUN_FAILED_MESSAGE;
      this.deps.logger.error(
        { err: cause, campaignId: campaign.id, runId: run.id, correlationId: getCorrelationId() },
        'engagement campaign run failed',
      );
      await this.deps.audit.record({
        action: 'engagement.run.failed',
        outcome: 'failure',
        actor: { type: 'system' },
        resource: { type: 'engagement-campaign', id: campaign.id },
        tenant: { organizationId: campaign.organization_id },
        metadata: { runId: run.id, correlationId: getCorrelationId() ?? null },
      });
    }
    await repository.finishRun(run.id, {
      status,
      targetCount: counts.target,
      queuedCount: counts.queued,
      skippedCount: counts.skipped,
      failedCount: counts.failed,
      error,
      at: this.now(),
    });
    return {
      runId: run.id,
      targetCount: counts.target,
      queuedCount: counts.queued,
      skippedCount: counts.skipped,
      failedCount: counts.failed,
      status,
    };
  }

  // --- the run ---------------------------------------------------------------------------------------

  private async execute(
    campaign: CampaignRow,
    run: RunRow,
    counts: Counts,
    kind: 'SCHEDULED' | 'MANUAL',
    options: { materialId?: string },
  ): Promise<void> {
    const repository = new EngagementRepository(this.deps.db);
    const now = this.now();
    await this.cancelQueued(campaign);

    let materials: MaterialCandidate[] = [];
    if (campaign.trigger_type === 'NEW_MATERIAL') {
      materials = await this.newMaterials(campaign, repository, now, options.materialId);
      if (materials.length === 0) return;
    }
    const context: RunContext = {
      runId: run.id,
      now,
      today: dayInZone(now, this.deps.timeZone),
      materials,
    };

    const thresholds = campaign.trigger_config.inactiveDays ?? [];
    const smallestThreshold = thresholds.length > 0 ? Math.min(...thresholds) : null;
    // Elapsed time is at least (days - 1) whole days when calendar days differ by `days`.
    const inactiveSince =
      campaign.target.studentStatus === 'NO_RECENT_ACTIVITY'
        ? new Date(now.getTime() - NO_RECENT_ACTIVITY_DAYS * 86_400_000)
        : smallestThreshold !== null
          ? new Date(now.getTime() - Math.max(smallestThreshold - 1, 0) * 86_400_000)
          : undefined;

    let afterUserId: string | undefined;
    for (;;) {
      const batch = await repository.audience(campaign, {
        afterUserId,
        limit: this.deps.batchSize,
        inactiveSince,
      });
      if (batch.length === 0) break;
      for (const student of batch) {
        counts.target += 1;
        try {
          const queued = await this.processStudent(campaign, student, context, inactiveSince);
          if (queued > 0) counts.queued += queued;
          else counts.skipped += 1;
        } catch (cause: unknown) {
          counts.failed += 1;
          // No contact data: the ids and the correlation id are enough to find it.
          this.deps.logger.error(
            {
              err: cause,
              campaignId: campaign.id,
              studentId: student.user_id,
              correlationId: getCorrelationId(),
            },
            'engagement message could not be queued',
          );
        }
      }
      afterUserId = batch[batch.length - 1]?.user_id;
      if (batch.length < this.deps.batchSize) break;
    }

    // Only a scheduled pass moves the cursor, and only when every student was evaluated.
    if (kind === 'SCHEDULED' && campaign.trigger_type === 'NEW_MATERIAL' && counts.failed === 0) {
      const last = materials[materials.length - 1];
      if (last) await repository.advanceMaterialCursor(campaign.id, last.publishedAt);
    }
  }

  private async newMaterials(
    campaign: CampaignRow,
    repository: EngagementRepository,
    now: Date,
    materialId: string | undefined,
  ): Promise<MaterialCandidate[]> {
    if (materialId) {
      const material = await repository.findMaterial(campaign.organization_id, materialId);
      if (!material || material.status !== 'PUBLISHED') return [];
      return [{ id: material.id, title: material.title, publishedAt: material.published_at }];
    }
    const lookbackHours = campaign.trigger_config.lookbackHours ?? LIMITS.lookbackHours.default;
    const floor = new Date(now.getTime() - lookbackHours * 3_600_000);
    const since =
      campaign.last_material_cursor && campaign.last_material_cursor > floor
        ? campaign.last_material_cursor
        : floor;
    const rows = await repository.publishedMaterialsSince(campaign.organization_id, since, 20);
    return rows.map((row) => ({ id: row.id, title: row.title, publishedAt: row.published_at }));
  }

  /**
   * One student, one transaction: eligibility is decided again right before the rows are written,
   * so a student who qualified or registered a moment ago is never messaged. Returns how many
   * messages (channel rows) were queued.
   */
  private async processStudent(
    campaign: CampaignRow,
    student: AudienceStudent,
    context: RunContext,
    inactiveSince: Date | undefined,
  ): Promise<number> {
    return withTransaction(this.deps.db, async (trx) => {
      const repository = new EngagementRepository(trx);
      const fresh = await this.eligible(campaign, student.user_id, trx, inactiveSince);
      if (!fresh) return 0;

      const subject = await this.chooseSubject(campaign, fresh.student, fresh.cycles, context, trx);
      if (!subject) return 0;

      const now = context.now;
      const cadence = campaign.cadence_frequency;
      const since = periodStart(cadence, now, this.deps.timeZone);
      const [lastQueuedAt, campaignMessages, studentMessages, row] = await Promise.all([
        repository.lastMessageAt(campaign.id, student.user_id),
        repository.countMessages(student.user_id, since, campaign.id),
        repository.countMessages(student.user_id, since),
        repository.preferences(student.user_id),
      ]);
      const blocker = sendBlocker({
        now,
        lastQueuedAt,
        cooldownHours: campaign.cooldown_hours,
        campaignMessagesInPeriod: campaignMessages,
        campaignMax: campaign.cadence_max_messages,
        studentMessagesInPeriod: studentMessages,
        studentMax: campaign.max_messages_per_student_per_period,
      });
      if (blocker) return 0;

      const preferences = row
        ? {
            email: row.email,
            sms: row.sms,
            promotional: row.promotional,
            inApp: row.in_app_engagement,
          }
        : DEFAULT_ENGAGEMENT_PREFERENCES;
      const channels = campaign.channels.filter((channel) => channelAllowed(channel, preferences));

      let queued = 0;
      for (const channel of channels) {
        if (await this.enqueue(trx, campaign, fresh.student, channel, subject, context)) {
          queued += 1;
        }
      }
      return queued;
    });
  }

  /** The student if they still belong to the campaign's audience (and can still re-attempt, where that matters). */
  private async eligible(
    campaign: CampaignRow,
    studentId: string,
    trx: Kysely<Database>,
    inactiveSince: Date | undefined,
  ): Promise<{ student: AudienceStudent; cycles: ReattemptCycle[] } | null> {
    const repository = new EngagementRepository(trx);
    const [student] = await repository.audience(campaign, {
      limit: 1,
      studentId,
      inactiveSince,
    });
    if (!student) return null;
    if (!needsReattempt(campaign)) return { student, cycles: [] };
    const outlook = await new ReattemptEligibility({
      db: trx,
      timeZone: this.deps.timeZone,
      now: () => this.now(),
    }).upcomingCycles(studentId);
    if (!outlook.eligible || outlook.cycles.length === 0) return null;
    return { student, cycles: outlook.cycles };
  }

  private async chooseSubject(
    campaign: CampaignRow,
    student: AudienceStudent,
    cycles: readonly ReattemptCycle[],
    context: RunContext,
    trx: Trx,
  ): Promise<Subject | null> {
    const repository = new EngagementRepository(trx);
    const keys = await repository.subjectKeys(campaign.id, student.user_id);
    const known = new Set(keys);
    const now = context.now;
    const zone = this.deps.timeZone;

    switch (campaign.trigger_type) {
      case 'NEW_MATERIAL': {
        // Only materials this student may see: the library's own visibility rule decides.
        const visible = await visibleMaterialsByIds(
          trx,
          student.user_id,
          context.materials.map((material) => material.id),
        );
        const fresh = visible.find((material) => !known.has(materialSubjectKey(material.id)));
        if (!fresh) return null;
        return {
          subjectKey: materialSubjectKey(fresh.id),
          materialId: fresh.id,
          examId: null,
          data: { materialTitle: fresh.title },
        };
      }
      case 'PRACTICE_REMINDER':
      case 'NO_ACTIVITY': {
        const lastActivity = student.last_activity_at ?? student.baseline_at;
        if (!lastActivity) return null;
        const lastDay = dayInZone(lastActivity, zone);
        const inactive = daysBetween(lastDay, context.today);
        const step = reminderStepDue(
          campaign.trigger_config.inactiveDays ?? [],
          inactive,
          sentSteps([...known], lastDay),
        );
        if (step === null) return null;
        return {
          subjectKey: stepSubjectKey(step, lastDay),
          materialId: null,
          examId: null,
          data: { reminderStep: step + 1 },
        };
      }
      case 'UPCOMING_REATTEMPT': {
        const cycle = cycles[0];
        if (!cycle) return null;
        const anchor = anchorInstant(
          campaign.trigger_config.anchor ?? 'REGISTRATION_DEADLINE',
          cycle,
        );
        const offset = offsetToSend(
          campaign.trigger_config.daysBefore ?? [],
          daysUntil(anchor, now, zone),
          sentOffsets([...known], cycle.examId),
        );
        if (offset === null) return null;
        return {
          subjectKey: cycleSubjectKey(cycle.examId, offset),
          materialId: null,
          examId: cycle.examId,
          data: {
            examName: cycle.name,
            examDate: this.formatDate(cycle.startsAt),
            daysToExam: Math.max(daysUntil(cycle.startsAt, now, zone), 0),
          },
        };
      }
      case 'REATTEMPT_REGISTRATION_OPEN': {
        const cycle = cycles.find(
          (candidate) =>
            (candidate.registrationOpensAt === null || candidate.registrationOpensAt <= now) &&
            (candidate.registrationClosesAt === null || candidate.registrationClosesAt > now) &&
            !known.has(registrationOpenSubjectKey(candidate.examId)),
        );
        if (!cycle) return null;
        return {
          subjectKey: registrationOpenSubjectKey(cycle.examId),
          materialId: null,
          examId: cycle.examId,
          data: { examName: cycle.name, examDate: this.formatDate(cycle.startsAt) },
        };
      }
    }
  }

  private formatDate(instant: Date): string {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: this.deps.timeZone,
      dateStyle: 'medium',
    }).format(instant);
  }

  /** Writes the notification row and hands the message to its queue. True when queued. */
  private async enqueue(
    trx: Trx,
    campaign: CampaignRow,
    student: AudienceStudent,
    channel: Channel,
    subject: Subject,
    context: RunContext,
  ): Promise<boolean> {
    const repository = new EngagementRepository(trx);
    const key = idempotencyKey(campaign.id, student.user_id, channel, subject.subjectKey);
    const id = await repository.insertNotification({
      organizationId: campaign.organization_id,
      campaignId: campaign.id,
      runId: context.runId,
      studentId: student.user_id,
      channel,
      templateEvent: campaign.template_event,
      subjectKey: subject.subjectKey,
      messageKey: messageKey(campaign.id, student.user_id, subject.subjectKey),
      materialId: subject.materialId,
      examId: subject.examId,
      idempotencyKey: key,
      now: context.now,
    });
    // Already handled by an earlier run: a repeated sweep changes nothing.
    if (!id) return false;

    const link = linkFor(campaign.trigger_type, { materialId: subject.materialId });
    const data = {
      studentName: student.full_name,
      actionUrl: `${this.deps.publicBaseUrl}${link}`,
      ...subject.data,
    };
    const reference = { module: 'engagement', id };

    if (channel === 'IN_APP') {
      if (!campaign.in_app) {
        await repository.deleteNotification(id);
        return false;
      }
      const notification = await new NotificationPublisher(trx).notify({
        organizationId: campaign.organization_id,
        userId: student.user_id,
        category: notificationCategoryFor(campaign.trigger_type),
        title: campaign.in_app.title,
        message: campaign.in_app.message,
        link,
      });
      await repository.attachProvider(id, 'IN_APP', notification.id, context.now);
      return true;
    }

    if (channel === 'EMAIL') {
      if (!isEmailEventType(campaign.template_event)) {
        await repository.deleteNotification(id);
        return false;
      }
      const result = await this.emails.enqueue(trx, {
        organizationId: campaign.organization_id,
        eventType: campaign.template_event,
        recipient: { userId: student.user_id, email: student.email, name: student.full_name },
        data,
        reference,
        idempotencyKey: key,
        now: context.now,
      });
      if (!result.queued) {
        // Not queued (opted out, no active template): leave no row, so a later run can try again.
        await repository.deleteNotification(id);
        return false;
      }
      await repository.attachProvider(id, 'EMAIL', result.notificationId, null);
      return true;
    }

    if (!isMessageEventType(campaign.template_event)) {
      await repository.deleteNotification(id);
      return false;
    }
    const result = await this.messages.enqueue(trx, {
      organizationId: campaign.organization_id,
      channel: 'SMS',
      eventType: campaign.template_event,
      recipient: { userId: student.user_id, phone: student.mobile, name: student.full_name },
      data,
      description: campaign.name.slice(0, 200),
      reference,
      idempotencyKey: key,
      maxAttempts: this.deps.smsMaxAttempts,
      now: context.now,
    });
    if (!result.queued) {
      await repository.deleteNotification(id);
      return false;
    }
    await repository.attachProvider(id, 'MESSAGE', result.notificationId, null);
    return true;
  }

  // --- cancelling ------------------------------------------------------------------------------------

  /**
   * Messages still waiting in the queue for a student who no longer belongs to the audience (they
   * qualified or registered) are cancelled before the delivery job sends them. A message that is
   * already being sent is left alone and shows up as sent when the status is synced.
   */
  async cancelQueued(campaign: CampaignRow): Promise<number> {
    const now = this.now();
    const inactive = campaign.status !== 'ACTIVE';
    const repository = new EngagementRepository(this.deps.db);
    const thresholds = campaign.trigger_config.inactiveDays ?? [];
    const inactiveSince =
      campaign.target.studentStatus === 'NO_RECENT_ACTIVITY'
        ? new Date(now.getTime() - NO_RECENT_ACTIVITY_DAYS * 86_400_000)
        : thresholds.length > 0
          ? new Date(now.getTime() - (Math.min(...thresholds) - 1) * 86_400_000)
          : undefined;
    let cancelled = 0;
    let after: string | null = null;
    for (;;) {
      const batch = await repository.queuedNotifications(campaign.id, after, 200);
      if (batch.length === 0) break;
      const decided = new Map<string, boolean>();
      for (const row of batch) {
        let keep = !inactive;
        if (keep) {
          const known = decided.get(row.student_id);
          if (known !== undefined) keep = known;
          else {
            const still = await this.eligible(
              campaign,
              row.student_id,
              this.deps.db,
              inactiveSince,
            );
            keep = still !== null;
            decided.set(row.student_id, keep);
          }
        }
        if (keep) continue;
        const reason = inactive ? FAILURE_REASONS.CAMPAIGN_INACTIVE : FAILURE_REASONS.NOT_ELIGIBLE;
        const done = await withTransaction(this.deps.db, async (trx) => {
          const reference = { module: 'engagement', id: row.id };
          const input = { organizationId: row.organization_id, reference, reason, now };
          let count = 0;
          if (row.provider_ref_type === 'EMAIL') {
            count = await this.emails.cancelQueued(trx, input);
          } else if (row.provider_ref_type === 'MESSAGE') {
            count = await this.messages.cancelQueued(trx, input);
          }
          if (count === 0) return false;
          await new EngagementRepository(trx).cancelNotification(row.id, reason, now);
          return true;
        });
        if (done) cancelled += 1;
      }
      after = batch[batch.length - 1]?.id ?? null;
      if (batch.length < 200) break;
    }
    return cancelled;
  }
}

export interface ReattemptCycle {
  readonly examId: string;
  readonly name: string;
  readonly startsAt: Date;
  readonly registrationOpensAt: Date | null;
  readonly registrationClosesAt: Date | null;
}

/** Re-attempt based triggers and audiences need the reattempt module's eligibility answer. */
export function needsReattempt(campaign: Pick<CampaignRow, 'trigger_type' | 'target'>): boolean {
  return (
    campaign.trigger_type === 'UPCOMING_REATTEMPT' ||
    campaign.trigger_type === 'REATTEMPT_REGISTRATION_OPEN' ||
    campaign.target.studentStatus === 'REATTEMPT_ELIGIBLE' ||
    campaign.target.studentStatus === 'UPCOMING_REATTEMPT'
  );
}
