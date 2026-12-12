import type { Kysely } from 'kysely';

import type { Database } from '../../database/schema.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { Level3Repository } from '../level3/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';

/**
 * Notifications of Level 3 results (docs/level3-results-api.md, decision 11): one in-app message
 * and one queued email per student, and one summary per school administrator. They run AFTER the
 * publication transaction commits and never throw: a failed notification is logged and the
 * publication stays. Emails carry an idempotency key, so a retried publish never queues a second.
 * They reuse the Level 3 email events (`LEVEL3_UPDATE`, `LEVEL3_SCHOOL_UPDATE`).
 */
export const LEVEL3_RESULT_LINK = '/app/student/level-3/result';

export type Level3ResultNotificationType = 'LEVEL_3_RESULT_PUBLISHED' | 'LEVEL_3_WINNER';

export interface ResultMessage {
  readonly type: Level3ResultNotificationType;
  readonly title: string;
  readonly message: string;
  readonly examName: string;
  readonly key: string;
}

export class Level3ResultsNotifier {
  private readonly emails = new EmailNotificationQueue();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger?: { error(object: unknown, message: string): void },
  ) {}

  async student(studentId: string, input: ResultMessage): Promise<void> {
    try {
      const student = await new Level3Repository(this.db).student(studentId);
      if (!student) return;
      await new NotificationPublisher(this.db).notify({
        organizationId: student.organization_id,
        userId: student.user_id,
        category: 'EXAM_SCHEDULE',
        title: input.title,
        message: input.message,
        link: LEVEL3_RESULT_LINK,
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
          link: LEVEL3_RESULT_LINK,
        },
        reference: { module: 'level3-results', id: studentId },
        idempotencyKey: `${input.type}:${input.key}:${studentId}`,
      });
    } catch (error) {
      this.logger?.error({ err: error, type: input.type }, 'level 3 result notification failed');
    }
  }

  /** One in-app message and email to every active administrator of a school. */
  async school(schoolId: string | null, input: ResultMessage): Promise<void> {
    if (!schoolId) return;
    try {
      const repository = new Level3Repository(this.db);
      const admins = await repository.schoolAdmins(schoolId);
      for (const admin of admins) {
        const owner = await this.db
          .selectFrom('users')
          .select('organization_id')
          .where('id', '=', admin.user_id)
          .executeTakeFirst();
        if (!owner) continue;
        await new NotificationPublisher(this.db).notify({
          organizationId: owner.organization_id,
          userId: admin.user_id,
          category: 'EXAM_SCHEDULE',
          title: input.title,
          message: input.message,
          link: null,
        });
        await this.emails.enqueue(this.db, {
          organizationId: owner.organization_id,
          eventType: 'LEVEL3_SCHOOL_UPDATE',
          recipient: { userId: admin.user_id, email: admin.email, name: admin.name },
          data: {
            schoolName: admin.school_name,
            title: input.title,
            message: input.message,
            examName: input.examName,
          },
          reference: { module: 'level3-results', id: schoolId },
          idempotencyKey: `${input.type}:SCHOOL:${input.key}:${admin.user_id}`,
        });
      }
    } catch (error) {
      this.logger?.error({ err: error, type: input.type }, 'level 3 school notification failed');
    }
  }
}
