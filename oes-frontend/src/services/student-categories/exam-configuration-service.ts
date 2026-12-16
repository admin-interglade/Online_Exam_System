import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { EXAM_CONFIGURATION_ENDPOINTS } from '@/services/endpoints';
import {
  type CreateExamInput,
  EXAM_PUBLICATION_STATUSES,
  type ExamEligibilityConfig,
  type ExamPublicationStatus,
  type ExamTemplateLink,
  type ExamUpdateInput,
} from '@/types/student-categories';

type UnknownRecord = Record<string, unknown>;

export const EXAM_CONFIGURATION_QUERY_KEY = ['admin', 'exam-configuration'] as const;

export function examConfigurationQueryKey(id: string) {
  return [...EXAM_CONFIGURATION_QUERY_KEY, id] as const;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** A whole, non-negative number of years; anything else is treated as "not configured". */
function optionalAge(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** A whole practice limit from 0 to 1000; anything else is "no override stored". */
function optionalLimit(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1000
    ? value
    : null;
}

/** One of the backend's EXAM_STATUSES; anything else is "not provided". */
export function publicationStatus(value: unknown): ExamPublicationStatus | null {
  return EXAM_PUBLICATION_STATUSES.find((status) => status === value) ?? null;
}

/**
 * Reads R20's response: the exam object, inside the `{ data }` envelope or bare. Only the fields
 * this screen shows are copied. An exam without an id is a broken response.
 */
export function parseExamConfiguration(payload: unknown): ExamEligibilityConfig {
  const exam = isRecord(payload) && isRecord(payload.data) ? payload.data : payload;
  const rawId = isRecord(exam) ? exam.id : null;
  const id = typeof rawId === 'number' ? String(rawId) : optionalText(rawId);
  if (!isRecord(exam) || id === null) {
    throw new ApiError('unknown', { cause: 'Unexpected exam configuration response shape' });
  }
  return {
    id,
    title: optionalText(exam.title) ?? optionalText(exam.name),
    publicationStatus: publicationStatus(exam.status),
    minAge: optionalAge(exam.minAge),
    maxAge: optionalAge(exam.maxAge),
    practiceDailyLimit: optionalLimit(exam.practiceDailyLimit),
    practiceLimitEnabled: exam.practiceLimitEnabled === true,
    categoryId: optionalText(exam.categoryId),
    examLevelId: optionalText(exam.examLevelId),
    templateVersion: templateLink(exam.templateVersion),
    mobileExamAllowed: exam.mobileExamAllowed !== false,
  };
}

/** Exactly the fields of the strict `CreateExam` schema; optional ones only when given. */
function createBody(input: CreateExamInput): CreateExamInput {
  return {
    code: input.code.trim(),
    title: input.title.trim(),
    ...(input.description !== undefined ? { description: input.description } : {}),
    categoryId: input.categoryId,
    examLevelId: input.examLevelId,
    ...(input.minAge !== undefined ? { minAge: input.minAge } : {}),
    ...(input.maxAge !== undefined ? { maxAge: input.maxAge } : {}),
    durationMinutes: input.durationMinutes,
    totalMarks: input.totalMarks,
    ...(input.passMarks !== undefined ? { passMarks: input.passMarks } : {}),
    ...(input.mobileExamAllowed !== undefined
      ? { mobileExamAllowed: input.mobileExamAllowed }
      : {}),
  };
}

/** The followed template version; anything incomplete counts as "none", never a guess. */
function templateLink(value: unknown): ExamTemplateLink | null {
  if (!isRecord(value)) return null;
  const versionId = optionalText(value.versionId);
  const templateId = optionalText(value.templateId);
  const name = optionalText(value.name);
  const status = optionalText(value.status);
  const type =
    value.templateType === 'PRACTICE' || value.templateType === 'ACTUAL'
      ? value.templateType
      : null;
  if (
    versionId === null ||
    templateId === null ||
    name === null ||
    status === null ||
    type === null ||
    typeof value.version !== 'number' ||
    !Number.isInteger(value.version)
  ) {
    return null;
  }
  return { versionId, templateId, version: value.version, name, templateType: type, status };
}

function updateBody(input: ExamUpdateInput): ExamUpdateInput {
  return {
    ...(input.minAge !== undefined ? { minAge: input.minAge } : {}),
    ...(input.maxAge !== undefined ? { maxAge: input.maxAge } : {}),
    ...(input.practiceDailyLimit !== undefined
      ? { practiceDailyLimit: input.practiceDailyLimit }
      : {}),
    ...(input.practiceLimitEnabled !== undefined
      ? { practiceLimitEnabled: input.practiceLimitEnabled }
      : {}),
    ...(input.templateVersionId !== undefined
      ? { templateVersionId: input.templateVersionId }
      : {}),
    ...(input.mobileExamAllowed !== undefined
      ? { mobileExamAllowed: input.mobileExamAllowed }
      : {}),
  };
}

/**
 * Exam configuration (R20–R22). Write responses are not relied on: after a change the exam is
 * re-read from the backend, which is the only source of truth.
 */
export const examConfigurationService = {
  /** R20. */
  async fetchExam(id: string, signal?: AbortSignal): Promise<ExamEligibilityConfig> {
    const payload = await http.get<unknown>(EXAM_CONFIGURATION_ENDPOINTS.exam(id), { signal });
    return parseExamConfiguration(payload);
  },

  /**
   * R21 (oes-backend `createExamBodySchema`). Returns the created exam's configuration (a new
   * exam is always DRAFT). No screen calls this yet.
   */
  async createExam(input: CreateExamInput): Promise<ExamEligibilityConfig> {
    const payload = await http.post<unknown>(EXAM_CONFIGURATION_ENDPOINTS.exams, createBody(input));
    return parseExamConfiguration(payload);
  },

  /** R22. */
  async updateExam(id: string, input: ExamUpdateInput): Promise<void> {
    await http.put<unknown>(EXAM_CONFIGURATION_ENDPOINTS.exam(id), updateBody(input));
  },
};
