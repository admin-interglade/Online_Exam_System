import type { DbExecutor } from '../../database/transaction.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import type { ExamSchedulingRepository, RecipientRow } from './exam-scheduling.repository.js';
import { formatInstant } from './exam-scheduling.rules.js';

export type SchedulingNotice =
  'ASSIGNED' | 'SLOT_CHANGED' | 'RESCHEDULED' | 'DEADLINE_CHANGED' | 'CANCELLED';

export interface NoticeEvent {
  readonly id: string;
  readonly name: string;
  readonly levelName: string;
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly registrationClosesAt: Date | null;
}

export interface NoticeCounts {
  readonly students: number;
  readonly schools: number;
}

/** Notices that also go out by email (the `EXAM_SCHEDULE` template). A cancellation never does. */
const EMAILED: ReadonlySet<SchedulingNotice> = new Set(['ASSIGNED', 'SLOT_CHANGED', 'RESCHEDULED']);

/**
 * Scheduling notifications on the existing OES notification system (ADR 0021): an in-app
 * notification (`EXAM_SCHEDULE`) for every affected student and school admin, and a queued
 * `EXAM_SCHEDULE` email for students. Everything is written with the caller's transaction, so
 * the change and its notifications commit or roll back together. Only QUEUED work is counted:
 * delivery belongs to the notification modules.
 */
export class SchedulingNotifier {
  private readonly emails = new EmailNotificationQueue();
  private readonly publisher: NotificationPublisher;

  constructor(
    private readonly db: DbExecutor,
    private readonly repository: ExamSchedulingRepository,
    private readonly timeZone: string,
    private readonly now: () => Date,
  ) {
    this.publisher = new NotificationPublisher(db);
  }

  private when(date: Date | null): string {
    return date ? formatInstant(date, this.timeZone) : 'a date to be confirmed';
  }

  private studentText(
    notice: SchedulingNotice,
    event: NoticeEvent,
    recipient: RecipientRow,
  ): { title: string; message: string } {
    const slot = recipient.slot_starts_at
      ? ` Your slot: ${this.when(recipient.slot_starts_at)}${recipient.slot_label ? ` (${recipient.slot_label})` : ''}.`
      : '';
    switch (notice) {
      case 'ASSIGNED':
        return {
          title: `Exam slot confirmed: ${event.name}`,
          message: `You are booked for ${event.name}.${slot || ` The exam starts ${this.when(event.startsAt)}.`}`,
        };
      case 'SLOT_CHANGED':
        return {
          title: `Your exam slot changed: ${event.name}`,
          message: `The slot for ${event.name} was changed.${slot}`,
        };
      case 'RESCHEDULED':
        return {
          title: `Exam rescheduled: ${event.name}`,
          message: `${event.name} now runs from ${this.when(event.startsAt)} to ${this.when(event.endsAt)}.${slot} Contact your school if you can no longer attend.`,
        };
      case 'DEADLINE_CHANGED':
        return {
          title: `Registration deadline changed: ${event.name}`,
          message: `The registration deadline for ${event.name} is now ${this.when(event.registrationClosesAt)}.`,
        };
      case 'CANCELLED':
        return {
          title: `Exam cancelled: ${event.name}`,
          message: `${event.name} has been cancelled. Your registration stays on record.`,
        };
    }
  }

  /** In-app notice (and email where the notice type has one) for each recipient. */
  async notifyStudents(input: {
    readonly organizationId: string;
    readonly event: NoticeEvent;
    readonly notice: SchedulingNotice;
    readonly recipients: readonly RecipientRow[];
    /** Distinguishes one business event from the next so a repeat never queues twice. */
    readonly token: string;
  }): Promise<number> {
    let count = 0;
    for (const recipient of input.recipients) {
      const text = this.studentText(input.notice, input.event, recipient);
      await this.publisher.notify({
        organizationId: input.organizationId,
        userId: recipient.student_id,
        category: 'EXAM_SCHEDULE',
        title: text.title,
        message: text.message,
        link: `/app/student/exam-events/${input.event.id}`,
      });
      count += 1;
      if (EMAILED.has(input.notice)) {
        await this.emails.enqueue(this.db, {
          organizationId: input.organizationId,
          eventType: 'EXAM_SCHEDULE',
          recipient: {
            userId: recipient.student_id,
            email: recipient.email,
            name: recipient.full_name,
          },
          data: {
            studentName: recipient.full_name,
            examName: input.event.name,
            examDate: this.when(recipient.slot_starts_at ?? input.event.startsAt),
            examLevel: input.event.levelName,
            schoolName: recipient.school_name,
          },
          reference: { module: 'exams', id: input.event.id },
          idempotencyKey: `exam-scheduling:${input.notice}:${recipient.registration_id}:${input.token}`,
          now: this.now(),
        });
      }
    }
    return count;
  }

  /** One in-app notice per active school admin of every school with an affected student. */
  async notifySchools(input: {
    readonly organizationId: string;
    readonly event: NoticeEvent;
    readonly notice: Exclude<SchedulingNotice, 'SLOT_CHANGED'>;
    readonly recipients: readonly RecipientRow[];
  }): Promise<number> {
    const perSchool = new Map<string, { name: string | null; students: number }>();
    for (const recipient of input.recipients) {
      if (recipient.school_id === null) continue;
      const entry = perSchool.get(recipient.school_id) ?? {
        name: recipient.school_name,
        students: 0,
      };
      entry.students += 1;
      perSchool.set(recipient.school_id, entry);
    }
    const admins = await this.repository.schoolAdmins(input.organizationId, [...perSchool.keys()]);
    let count = 0;
    for (const admin of admins) {
      const school = perSchool.get(admin.school_id);
      if (!school) continue;
      const students = `${String(school.students)} of your students ${school.students === 1 ? 'is' : 'are'}`;
      const text = this.schoolText(input.notice, input.event, students);
      await this.publisher.notify({
        organizationId: input.organizationId,
        userId: admin.user_id,
        category: 'EXAM_SCHEDULE',
        title: text.title,
        message: text.message,
        link: `/app/exam-scheduling/${input.event.id}`,
      });
      count += 1;
    }
    return count;
  }

  private schoolText(
    notice: Exclude<SchedulingNotice, 'SLOT_CHANGED'>,
    event: NoticeEvent,
    students: string,
  ): { title: string; message: string } {
    switch (notice) {
      case 'ASSIGNED':
        return {
          title: `Students assigned: ${event.name}`,
          message: `${students} now assigned to a slot of ${event.name}.`,
        };
      case 'RESCHEDULED':
        return {
          title: `Exam rescheduled: ${event.name}`,
          message: `${event.name} now runs from ${this.when(event.startsAt)} to ${this.when(event.endsAt)}; ${students} affected.`,
        };
      case 'DEADLINE_CHANGED':
        return {
          title: `Registration deadline changed: ${event.name}`,
          message: `The deadline for ${event.name} is now ${this.when(event.registrationClosesAt)}; ${students} registered.`,
        };
      case 'CANCELLED':
        return {
          title: `Exam cancelled: ${event.name}`,
          message: `${event.name} has been cancelled; ${students} affected. Their registrations stay on record.`,
        };
    }
  }
}
