import { ApiError } from '@/services/api/api-error';
import { addDays, parseIsoDate, todayIso, toIsoDate } from '@/utils/date';

import {
  SAMPLE_CATEGORY_RULES,
  SAMPLE_EXAMS,
  SAMPLE_GRADES,
  SAMPLE_LATENCY_MS,
  SAMPLE_LEVELS,
  type SampleExam,
} from './sample-program-config';

/*
 * A stand-in for the backend's public exam endpoints, driven by sample-program-config.ts.
 * It answers with raw payloads in the proposed contract shape, so the same parsers run on
 * sample and real responses. All status and eligibility decisions happen HERE, on the
 * "server" side, exactly where the real backend will make them; React only displays them.
 */

function wait(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, SAMPLE_LATENCY_MS);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new ApiError('cancelled'));
    });
  });
}

function instant(daysFromToday: number, time: string, utcOffset: string): string {
  return `${toIsoDate(addDays(new Date(), daysFromToday))}T${time}:00${utcOffset}`;
}

function toPayload(exam: SampleExam) {
  const opensAt =
    exam.registrationOpensInDays === null
      ? null
      : instant(exam.registrationOpensInDays, '09:00', exam.utcOffset);
  const closesAt = instant(exam.registrationClosesInDays, '23:59', exam.utcOffset);
  const startsAt = instant(exam.examStartsInDays, '10:00', exam.utcOffset);
  const endsAt = instant(
    exam.examStartsInDays + exam.examDurationDays - 1,
    '17:00',
    exam.utcOffset,
  );

  const now = Date.now();
  let status = 'completed';
  if (now < Date.parse(endsAt)) status = 'registration-closed';
  if (now < Date.parse(closesAt)) status = 'registration-open';
  if (opensAt && now < Date.parse(opensAt)) status = 'upcoming';

  return {
    id: exam.id,
    name: exam.name,
    published: exam.published,
    level: SAMPLE_LEVELS.find((level) => level.id === exam.levelId),
    categories: SAMPLE_CATEGORY_RULES.filter((rule) => exam.categoryIds.includes(rule.id)).map(
      ({ id, name }) => ({ id, name }),
    ),
    examStartsAt: startsAt,
    examEndsAt: endsAt,
    registrationOpensAt: opensAt,
    registrationClosesAt: closesAt,
    timeZone: exam.timeZone,
    status,
    canRegister: status === 'registration-open' && exam.registrationWorkflow === 'self-service',
  };
}

function publishedPayloads() {
  return SAMPLE_EXAMS.filter((exam) => exam.published).map(toPayload);
}

function ageOn(dateOfBirth: Date, reference: Date): number {
  const hadBirthday =
    reference.getMonth() > dateOfBirth.getMonth() ||
    (reference.getMonth() === dateOfBirth.getMonth() &&
      reference.getDate() >= dateOfBirth.getDate());
  return reference.getFullYear() - dateOfBirth.getFullYear() - (hadBirthday ? 0 : 1);
}

const CALENDAR_STEP = 'See the exam calendar for upcoming dates and registration deadlines.';

export const samplePublicApi = {
  async getExamSchedules(signal?: AbortSignal): Promise<unknown> {
    await wait(signal);
    return { items: publishedPayloads() };
  },

  async getEligibilityOptions(signal?: AbortSignal): Promise<unknown> {
    await wait(signal);
    return {
      grades: SAMPLE_GRADES,
      examSpecific: true,
      exams: publishedPayloads()
        .filter((exam) => exam.status !== 'completed')
        .map(({ id, name }) => ({ id, name })),
    };
  },

  async checkEligibility(body: {
    dateOfBirth: string;
    gradeId: string;
    examId: string | null;
  }): Promise<unknown> {
    await wait();
    const dob = parseIsoDate(body.dateOfBirth);
    const grade = SAMPLE_GRADES.find((item) => item.id === body.gradeId);
    const exam = SAMPLE_EXAMS.find((item) => item.published && item.id === body.examId);
    if (!dob || body.dateOfBirth > todayIso() || !grade || !exam) {
      throw new ApiError('validation', { status: 422 });
    }

    const rule = SAMPLE_CATEGORY_RULES.find((item) => item.gradeIds.includes(grade.id));
    if (!rule) {
      return {
        outcome: 'no-category',
        category: null,
        explanation: `No exam category is configured for ${grade.name} in this program.`,
        nextSteps: ['Contact the program team if you think your grade should be included.'],
        canRegister: false,
      };
    }

    const payload = toPayload(exam);
    const reference = parseIsoDate(payload.examStartsAt.slice(0, 10)) ?? new Date();
    const age = ageOn(dob, reference);
    const notEligible = (explanation: string) => ({
      outcome: 'not-eligible',
      category: null,
      explanation,
      nextSteps: [CALENDAR_STEP, 'Check again with another exam that suits your category.'],
      canRegister: false,
    });

    if (age < rule.minAge || age > rule.maxAge) {
      return notEligible(
        `${rule.name} (${grade.name}) is for students aged ${rule.minAge} to ${rule.maxAge} on the exam date. You will be ${age}.`,
      );
    }
    if (exam.categoryIds.length > 0 && !exam.categoryIds.includes(rule.id)) {
      return notEligible(`${exam.name} is not open to ${rule.name}.`);
    }

    return {
      outcome: 'eligible',
      category: { id: rule.id, name: rule.name, description: rule.description },
      explanation: `Based on ${grade.name} and your age on the exam date (${age}), you compete in ${rule.name}.`,
      nextSteps: payload.canRegister
        ? [
            'Register before the deadline shown on the exam calendar.',
            'Keep your school details ready.',
          ]
        : [CALENDAR_STEP, 'Registration is not open for this exam on the public site right now.'],
      canRegister: payload.canRegister,
    };
  },
};
