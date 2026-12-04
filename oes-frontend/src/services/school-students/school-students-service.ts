import { http } from '@/services/api/api-client';
import { GUARDIAN_CONSENT_ENDPOINTS, SCHOOL_STUDENT_ENDPOINTS } from '@/services/endpoints';
import {
  type CategoryPreview,
  type GiveConsentRequest,
  type OwnConsent,
  type RegisterSchoolStudentRequest,
  type RegistrationOutcome,
  type SchoolStudentDetail,
  type SchoolStudentListQuery,
  type SchoolStudentOptions,
  type SchoolStudentPage,
  type UpdateOutcome,
  type UpdateSchoolStudentRequest,
} from '@/types/school-students';

import {
  parseCategoryPreview,
  parseOwnConsent,
  parseRegistrationOutcome,
  parseSchoolStudent,
  parseSchoolStudentOptions,
  parseSchoolStudentPage,
  parseStudentOfResult,
  parseUpdateOutcome,
} from './school-students-parsers';

/** Query parameters of the list request: only what is set. Never contains a school id. */
export function listParams(query: SchoolStudentListQuery): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, pageSize: query.pageSize };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.grade !== null) params.grade = query.grade;
  if (query.category) params.category = query.category;
  if (query.status) params.status = query.status;
  if (query.activation) params.activation = query.activation;
  if (query.consent) params.consent = query.consent;
  params.sort = `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`;
  return params;
}

export const SCHOOL_STUDENT_QUERY_KEYS = {
  all: ['school-students'] as const,
  options: () => [...SCHOOL_STUDENT_QUERY_KEYS.all, 'options'] as const,
  list: (query: SchoolStudentListQuery) =>
    [...SCHOOL_STUDENT_QUERY_KEYS.all, 'list', query] as const,
  student: (id: string) => [...SCHOOL_STUDENT_QUERY_KEYS.all, 'student', id] as const,
  preview: (dateOfBirth: string, grade: number) =>
    [...SCHOOL_STUDENT_QUERY_KEYS.all, 'preview', dateOfBirth, grade] as const,
  consent: () => ['guardian-consent'] as const,
};

/** School student management API (School Admin). Every call throws ApiError on failure. */
export const schoolStudentsService = {
  async fetchOptions(signal?: AbortSignal): Promise<SchoolStudentOptions> {
    return parseSchoolStudentOptions(
      await http.get<unknown>(SCHOOL_STUDENT_ENDPOINTS.options, { signal }),
    );
  },
  async previewCategory(
    dateOfBirth: string,
    grade: number,
    signal?: AbortSignal,
  ): Promise<CategoryPreview> {
    return parseCategoryPreview(
      await http.get<unknown>(SCHOOL_STUDENT_ENDPOINTS.categoryPreview, {
        signal,
        params: { dateOfBirth, grade },
      }),
    );
  },
  async fetchStudents(
    query: SchoolStudentListQuery,
    signal?: AbortSignal,
  ): Promise<SchoolStudentPage> {
    return parseSchoolStudentPage(
      await http.get<unknown>(SCHOOL_STUDENT_ENDPOINTS.students, {
        signal,
        params: listParams(query),
      }),
    );
  },
  async fetchStudent(id: string, signal?: AbortSignal): Promise<SchoolStudentDetail> {
    return parseSchoolStudent(
      await http.get<unknown>(SCHOOL_STUDENT_ENDPOINTS.student(id), { signal }),
    );
  },
  async register(request: RegisterSchoolStudentRequest): Promise<RegistrationOutcome> {
    return parseRegistrationOutcome(
      await http.post<unknown>(SCHOOL_STUDENT_ENDPOINTS.students, request),
    );
  },
  async update(id: string, request: UpdateSchoolStudentRequest): Promise<UpdateOutcome> {
    return parseUpdateOutcome(
      await http.patch<unknown>(SCHOOL_STUDENT_ENDPOINTS.student(id), request),
    );
  },
  async deactivate(id: string, reason: string): Promise<SchoolStudentDetail> {
    return parseStudentOfResult(
      await http.post<unknown>(SCHOOL_STUDENT_ENDPOINTS.deactivate(id), { reason }),
    );
  },
  async reactivate(id: string, reason: string): Promise<SchoolStudentDetail> {
    return parseStudentOfResult(
      await http.post<unknown>(SCHOOL_STUDENT_ENDPOINTS.reactivate(id), { reason }),
    );
  },
  async resendActivation(id: string): Promise<SchoolStudentDetail> {
    return parseSchoolStudent(
      await http.post<unknown>(SCHOOL_STUDENT_ENDPOINTS.resendActivation(id)),
    );
  },
};

/** The signed-in student's own guardian consent. */
export const guardianConsentService = {
  async fetch(signal?: AbortSignal): Promise<OwnConsent> {
    return parseOwnConsent(await http.get<unknown>(GUARDIAN_CONSENT_ENDPOINTS.consent, { signal }));
  },
  async give(request: GiveConsentRequest): Promise<OwnConsent> {
    return parseOwnConsent(await http.post<unknown>(GUARDIAN_CONSENT_ENDPOINTS.consent, request));
  },
};
