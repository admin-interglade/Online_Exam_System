import { type Kysely, sql } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { MessageNotificationQueue } from '../message-notifications/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import {
  BROADCAST_CHANNELS,
  type BroadcastChannel,
  CHANNEL_LABELS,
  describeInterval,
  normalizeIntervals,
  REMINDER_LIMITS,
  splitDueIntervals,
} from './broadcasts.rules.js';
import type { ReminderSettingsBody, ReminderSettingsDto } from './broadcasts.schemas.js';

export interface ExamRemindersDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly timeZone: string;
  readonly smsMaxAttempts: number;
  readonly now?: () => Date;
}

interface DueRow {
  exam_id: string;
  organization_id: string;
  title: string;
  starts_at: Date;
  level_name: string | null;
  channels: BroadcastChannel[];
  due: number[];
}

interface RegisteredStudent {
  user_id: string;
  email: string;
  mobile: string;
  full_name: string;
  school_name: string | null;
}

/**
 * Automatic exam reminders: the settings a Portal Admin manages, and the job that sends them.
 *
 * A reminder goes to every student with a CONFIRMED registration for an exam that is SCHEDULED or
 * PUBLISHED, at each configured number of hours before the exam starts. Each exam, start time and
 * interval is handled once (`exam_reminder_dispatches`), so a reminder is never repeated; when
 * several intervals are due together only the shortest is sent. A rescheduled exam has a new
 * start time and is reminded again.
 */
export class ExamRemindersService {
  private readonly emails = new EmailNotificationQueue();
  private readonly messages = new MessageNotificationQueue();

  constructor(private readonly deps: ExamRemindersDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  // --- settings -----------------------------------------------------------------------------

  async settings(principal: Principal): Promise<ReminderSettingsDto> {
    const organizationId = this.organizationOf(principal);
    const row = await this.deps.db
      .selectFrom('exam_reminder_settings as s')
      .leftJoin('users as u', 'u.id', 's.updated_by')
      .select(['s.enabled', 's.intervals_hours', 's.channels', 's.updated_at'])
      .select(sql<string | null>`coalesce(u.display_name, u.email)`.as('updated_by_name'))
      .where('s.organization_id', '=', organizationId)
      .executeTakeFirst();
    return {
      enabled: row?.enabled ?? false,
      intervalsHours: normalizeIntervals(row?.intervals_hours ?? []),
      channels: BROADCAST_CHANNELS.filter((channel) => row?.channels.includes(channel)),
      availableChannels: BROADCAST_CHANNELS.map((code) => ({ code, label: CHANNEL_LABELS[code] })),
      limits: { ...REMINDER_LIMITS },
      updatedAt: row?.updated_at.toISOString() ?? null,
      updatedBy: row?.updated_by_name ?? null,
    };
  }

  async updateSettings(
    principal: Principal,
    body: ReminderSettingsBody,
  ): Promise<ReminderSettingsDto> {
    const organizationId = this.organizationOf(principal);
    const values = {
      enabled: body.enabled,
      intervals_hours: normalizeIntervals(body.intervalsHours),
      channels: BROADCAST_CHANNELS.filter((channel) => body.channels.includes(channel)),
      updated_by: principal.userId,
    };
    await this.deps.db
      .insertInto('exam_reminder_settings')
      .values({ organization_id: organizationId, ...values, created_by: principal.userId })
      .onConflict((conflict) => conflict.column('organization_id').doUpdateSet(values))
      .execute();
    await this.deps.audit.record({
      action: 'exam-reminders.settings.updated',
      outcome: 'success',
      resource: { type: 'exam-reminder-settings', id: organizationId },
      tenant: { organizationId },
      metadata: {
        enabled: values.enabled,
        intervalsHours: values.intervals_hours,
        channels: values.channels,
      },
    });
    return this.settings(principal);
  }

  // --- job ----------------------------------------------------------------------------------

  job(): BackgroundJob {
    return { name: 'exam-reminders', runOnce: () => this.runOnce() };
  }

  /** Handles the due reminders of at most one exam. True when there was one. */
  async runOnce(): Promise<boolean> {
    const now = this.now();
    const { rows } = await sql<DueRow>`
      select e.id as exam_id, e.organization_id, e.title, e.starts_at, s.channels,
        (select l.name from exam_levels l where l.id = e.exam_level_id) as level_name,
        array_agg(i.hours order by i.hours) as due
      from exam_reminder_settings s
      join exams e on e.organization_id = s.organization_id
      cross join lateral unnest(s.intervals_hours) as i(hours)
      where s.enabled and cardinality(s.channels) > 0
        and e.status in ('SCHEDULED', 'PUBLISHED')
        and e.starts_at > ${now}
        and e.starts_at - make_interval(hours => i.hours) <= ${now}
        and not exists (
          select 1 from exam_reminder_dispatches d
          where d.exam_id = e.id and d.exam_starts_at = e.starts_at and d.interval_hours = i.hours)
      group by e.id, s.channels
      order by e.starts_at
      limit 1
    `.execute(this.deps.db);
    const due = rows[0];
    const split = due ? splitDueIntervals(due.due) : null;
    if (!due || !split) return false;

    try {
      const recipients = await withTransaction(this.deps.db, async (trx) => {
        // The dispatch rows are the claim: a second worker inserts nothing and stops.
        const claimed = await trx
          .insertInto('exam_reminder_dispatches')
          .values(
            [split.send, ...split.superseded].map((hours) => ({
              exam_id: due.exam_id,
              exam_starts_at: due.starts_at,
              interval_hours: hours,
              outcome: hours === split.send ? ('SENT' as const) : ('SUPERSEDED' as const),
            })),
          )
          .onConflict((conflict) => conflict.doNothing())
          .returning(['id', 'interval_hours'])
          .execute();
        const dispatch = claimed.find((row) => row.interval_hours === split.send);
        if (!dispatch) return null;
        const students = await sql<RegisteredStudent>`
          select u.id as user_id, u.email, u.mobile, sp.full_name,
            (select sc.name from schools sc where sc.id = sp.school_id) as school_name
          from exam_registrations r
          join users u on u.id = r.student_id
          join student_profiles sp on sp.user_id = u.id
          where r.exam_id = ${due.exam_id} and r.status = 'CONFIRMED' and u.status = 'ACTIVE'
          order by u.id
        `.execute(trx);
        for (const student of students.rows) await this.remind(trx, due, split.send, student);
        await trx
          .updateTable('exam_reminder_dispatches')
          .set({ recipients: students.rows.length })
          .where('id', '=', dispatch.id)
          .execute();
        return students.rows.length;
      });
      if (recipients !== null) {
        await this.deps.audit.record({
          action: 'exam-reminders.reminder.sent',
          outcome: 'success',
          actor: { type: 'system' },
          resource: { type: 'exam', id: due.exam_id },
          tenant: { organizationId: due.organization_id },
          metadata: { intervalHours: split.send, superseded: split.superseded, recipients },
        });
      }
    } catch (error: unknown) {
      // Nothing was committed, so the same reminder is tried again on a later run.
      this.deps.logger.error({ err: error, examId: due.exam_id }, 'exam reminder run failed');
      return false;
    }
    return true;
  }

  private async remind(
    trx: Parameters<Parameters<typeof withTransaction>[1]>[0],
    exam: DueRow,
    intervalHours: number,
    student: RegisteredStudent,
  ): Promise<void> {
    const examDate = new Intl.DateTimeFormat('en-IN', {
      timeZone: this.deps.timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(exam.starts_at);
    const data = {
      studentName: student.full_name,
      examName: exam.title,
      examDate,
      examLevel: exam.level_name,
      schoolName: student.school_name,
    };
    const reference = { module: 'exams', id: exam.exam_id };
    const key = (channel: BroadcastChannel) =>
      `exam-reminder:${exam.exam_id}:${exam.starts_at.toISOString()}:${String(intervalHours)}:${student.user_id}:${channel}`;
    for (const channel of exam.channels) {
      if (channel === 'IN_APP') {
        await new NotificationPublisher(trx).notify({
          organizationId: exam.organization_id,
          userId: student.user_id,
          category: 'EXAM_REMINDER',
          title: `Reminder: ${exam.title}`,
          message: `Your exam starts in ${describeInterval(intervalHours)}, on ${examDate}.`,
        });
      } else if (channel === 'EMAIL') {
        await this.emails.enqueue(trx, {
          organizationId: exam.organization_id,
          eventType: 'EXAM_REMINDER',
          recipient: { userId: student.user_id, email: student.email, name: student.full_name },
          data,
          reference,
          idempotencyKey: key(channel),
          now: this.now(),
        });
      } else {
        await this.messages.enqueue(trx, {
          organizationId: exam.organization_id,
          channel: 'SMS',
          eventType: 'EXAM_REMINDER',
          recipient: { userId: student.user_id, phone: student.mobile, name: student.full_name },
          data,
          description: `Reminder: ${exam.title}`,
          reference,
          idempotencyKey: key(channel),
          maxAttempts: this.deps.smsMaxAttempts,
          now: this.now(),
        });
      }
    }
  }
}
