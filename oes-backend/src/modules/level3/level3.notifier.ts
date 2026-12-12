import type { Kysely } from 'kysely';

import type { Database } from '../../database/schema.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import { Level3Repository } from './level3.repository.js';

/**
 * Notifications of Level 3 (docs/level3-api.md, decision 13): an in-app message and a queued
 * email per student, and one summary per school administrator. They run AFTER the business
 * transaction commits and never throw: a failed notification is logged and the allocation stays.
 * Emails carry an idempotency key, so a retried event never queues a second one.
 */
export const LEVEL3_LINK = '/app/student/level-3';

export type Level3NotificationType =
  | 'LEVEL_3_SHORTLISTED'
  | 'LEVEL_3_VENUE_ALLOCATED'
  | 'LEVEL_3_ALLOCATION_CHANGED'
  | 'LEVEL_3_ADMIT_CARD_AVAILABLE'
  | 'LEVEL_3_ATTENDANCE_CONFIRMED';

export interface Level3Message {
  readonly type: Level3NotificationType;
  readonly title: string;
  readonly message: string;
  readonly examName: string;
  /** One key per business event and recipient (the email idempotency key). */
  readonly key: string;
}

export class Level3Notifier {
  private readonly emails = new EmailNotificationQueue();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger?: { error(object: unknown, message: string): void },
  ) {}

  /** In-app notification and email to one student. */
  async student(studentId: string, input: Level3Message): Promise<void> {
    try {
      const student = await new Level3Repository(this.db).student(studentId);
      if (!student) return;
      await new NotificationPublisher(this.db).notify({
        organizationId: student.organization_id,
        userId: student.user_id,
        category: 'EXAM_SCHEDULE',
        title: input.title,
        message: input.message,
        link: LEVEL3_LINK,
      });
      await this.emails.enqueue(this.db, {
        organizationId: student.organization_id,
        eventType: 'LEVEL3_UPDATE',
        recipient: { userId: student.user_id, email: student.email, name: student.full_name },
        data: {
          studentName: student.full_name,
          title: input.title,
          message: input.message,
          examName: input.examName,
          link: LEVEL3_LINK,
        },
        reference: { module: 'level3', id: studentId },
        idempotencyKey: `${input.type}:${input.key}:${studentId}`,
      });
    } catch (error) {
      this.logger?.error({ err: error, type: input.type }, 'level 3 student notification failed');
    }
  }

  /** In-app notification and email to every active administrator of a school. */
  async school(schoolId: string | null, input: Level3Message): Promise<void> {
    if (!schoolId) return;
    try {
      const admins = await new Level3Repository(this.db).schoolAdmins(schoolId);
      for (const admin of admins) {
        const student = await this.organizationOf(admin.user_id);
        if (!student) continue;
        await new NotificationPublisher(this.db).notify({
          organizationId: student,
          userId: admin.user_id,
          category: 'EXAM_SCHEDULE',
          title: input.title,
          message: input.message,
          link: null,
        });
        await this.emails.enqueue(this.db, {
          organizationId: student,
          eventType: 'LEVEL3_SCHOOL_UPDATE',
          recipient: { userId: admin.user_id, email: admin.email, name: admin.name },
          data: {
            schoolName: admin.school_name,
            title: input.title,
            message: input.message,
            examName: input.examName,
          },
          reference: { module: 'level3', id: schoolId },
          idempotencyKey: `${input.type}:SCHOOL:${input.key}:${admin.user_id}`,
        });
      }
    } catch (error) {
      this.logger?.error({ err: error, type: input.type }, 'level 3 school notification failed');
    }
  }

  private async organizationOf(userId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('users')
      .select('organization_id')
      .where('id', '=', userId)
      .executeTakeFirst();
    return row?.organization_id ?? null;
  }
}
