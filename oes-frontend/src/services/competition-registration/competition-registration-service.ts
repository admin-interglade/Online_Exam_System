import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { COMPETITION_REGISTRATION_ENDPOINTS } from '@/services/endpoints';
import {
  type CompetitionRegistration,
  type CompetitionRegistrationRequest,
  type CompetitionRegistrationStatus,
} from '@/types/competition-registration';

type UnknownRecord = Record<string, unknown>;

const STATUSES: readonly CompetitionRegistrationStatus[] = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'CANCELLED',
];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Reads `{ data: { registrationId, examId, status } }`; anything else is a contract break. */
export function parseCompetitionRegistration(
  payload: unknown,
  examId: string,
): CompetitionRegistration {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
  const registrationId = text(data?.registrationId) ?? text(data?.id);
  const status = STATUSES.find((value) => value === data?.status);
  if (!data || !registrationId || !status) {
    throw new ApiError('unknown', { cause: 'Unexpected competition registration response shape' });
  }
  return { registrationId, examId: text(data.examId) ?? examId, status };
}

export const competitionRegistrationService = {
  /** Enrolls the signed-in student in an exam. The backend decides eligibility and the fee. */
  async register(
    examId: string,
    request: CompetitionRegistrationRequest,
  ): Promise<CompetitionRegistration> {
    const payload = await http.post<unknown>(
      COMPETITION_REGISTRATION_ENDPOINTS.register(examId),
      request,
    );
    return parseCompetitionRegistration(payload, examId);
  },
};
