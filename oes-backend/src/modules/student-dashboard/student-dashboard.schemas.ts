import { z } from 'zod';

const iso = z.iso.datetime();

/** R18 response. Every section is `null` / `[]` when it does not exist yet (never omitted). */
export const studentDashboardSchema = z
  .object({
    registration: z.object({ status: z.string() }),
    payment: z.object({
      status: z.enum(['NOT_APPLICABLE', 'PENDING', 'PROCESSING', 'PAID', 'FAILED', 'REFUNDED']),
      amountDue: z.object({ amountMinor: z.int(), currency: z.string() }).nullable(),
      canPay: z.boolean(),
    }),
    level: z.object({
      current: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      qualification: z
        .object({
          status: z.enum(['QUALIFIED', 'NOT_QUALIFIED', 'PENDING']),
          updatedAt: iso.nullable(),
        })
        .nullable(),
    }),
    upcomingExam: z
      .object({
        id: z.uuid(),
        title: z.string(),
        levelName: z.string().nullable(),
        startsAt: iso,
        endsAt: iso,
        durationMinutes: z.int().nullable(),
        timeZone: z.string().nullable(),
        windowStatus: z.enum(['NOT_OPEN', 'OPEN', 'CLOSED']),
        startsInSeconds: z.int().nullable(),
        endsInSeconds: z.int().nullable(),
        canStart: z.boolean(),
        /**
         * The student's own registration for this exam (`exam_registrations.status`), or null when
         * they have not enrolled. Lets the dashboard offer Enroll, Pay Now or nothing (M15).
         */
        registrationStatus: z.enum(['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED']).nullable(),
      })
      .nullable(),
    practice: z.object({
      usedToday: z.int(),
      dailyLimit: z.int(),
      remainingToday: z.int(),
    }),
    latestResult: z
      .object({
        id: z.uuid(),
        title: z.string(),
        kind: z.enum(['EXAM', 'PRACTICE']),
        percentage: z.number().nullable(),
        outcome: z.enum(['PASS', 'FAIL', 'DISQUALIFIED']).nullable(),
        status: z.enum(['PROVISIONAL', 'PUBLISHED']),
        completedAt: iso,
      })
      .nullable(),
    leaderboard: z
      .object({
        rank: z.int(),
        totalParticipants: z.int(),
        scopeLabel: z.string().nullable(),
      })
      .nullable(),
    studyMaterials: z.array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        description: z.string().nullable(),
        category: z.string().nullable(),
        materialType: z.string().nullable(),
        url: z.string().nullable(),
      }),
    ),
    notifications: z.array(
      z.object({
        id: z.uuid(),
        kind: z.enum(['NOTIFICATION', 'ANNOUNCEMENT']),
        title: z.string(),
        message: z.string().nullable(),
        createdAt: iso,
        /** Null for announcements: they have no per-user read state. */
        read: z.boolean().nullable(),
      }),
    ),
  })
  .meta({ id: 'StudentDashboard' });

export type StudentDashboardDto = z.infer<typeof studentDashboardSchema>;
