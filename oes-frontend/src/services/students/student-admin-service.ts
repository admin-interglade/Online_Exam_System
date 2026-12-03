import { http } from '@/services/api/api-client';
import { STUDENT_ADMIN_ENDPOINTS } from '@/services/endpoints';
import {
  type ChangeRequestStatus,
  type MergeRequest,
  type StudentListQuery,
  type UpdateStudentRequest,
} from '@/types/students';

import { studentParsers } from './student-parsers';

export const STUDENT_QUERY_KEYS = {
  all: ['admin-students'] as const,
  options: () => [...STUDENT_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...STUDENT_QUERY_KEYS.all, 'list'] as const,
  list: (query: StudentListQuery) => [...STUDENT_QUERY_KEYS.lists(), query] as const,
  student: (id: string) => [...STUDENT_QUERY_KEYS.all, 'student', id] as const,
  section: (id: string, section: string) => [...STUDENT_QUERY_KEYS.student(id), section] as const,
  mergePreview: (sourceId: string, targetId: string) =>
    [...STUDENT_QUERY_KEYS.all, 'merge-preview', sourceId, targetId] as const,
  changeRequests: (status: ChangeRequestStatus, page: number, pageSize: number) =>
    [...STUDENT_QUERY_KEYS.all, 'change-requests', status, page, pageSize] as const,
};

/** Only filters with a value are sent. */
export function studentListParams(query: StudentListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  for (const key of ['name', 'email', 'mobile'] as const) {
    if (query[key].trim() !== '') params[key] = query[key].trim();
  }
  if (query.schoolId) params.schoolId = query.schoolId;
  if (query.category) params.category = query.category;
  if (query.grade !== null) params.grade = String(query.grade);
  if (query.status) params.status = query.status;
  return params;
}

/** Central student management for Portal Admins. Every call throws ApiError on failure. */
export const studentAdminService = {
  async fetchOptions(signal?: AbortSignal) {
    return studentParsers.options(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.options, { signal }),
    );
  },
  async fetchStudents(query: StudentListQuery, signal?: AbortSignal) {
    return studentParsers.page(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.list, {
        signal,
        params: studentListParams(query),
      }),
    );
  },
  async fetchStudent(id: string, signal?: AbortSignal) {
    return studentParsers.detail(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.detail(id), { signal }),
    );
  },
  async fetchPayments(id: string, signal?: AbortSignal) {
    return studentParsers.payments(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.payments(id), { signal }),
    );
  },
  async fetchAttempts(id: string, signal?: AbortSignal) {
    return studentParsers.attempts(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.attempts(id), { signal }),
    );
  },
  async fetchResults(id: string, signal?: AbortSignal) {
    return studentParsers.results(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.results(id), { signal }),
    );
  },
  async fetchProctoring(id: string, signal?: AbortSignal) {
    return studentParsers.proctoring(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.proctoring(id), { signal }),
    );
  },
  async fetchHistory(id: string, signal?: AbortSignal) {
    return studentParsers.history(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.history(id), { signal }),
    );
  },
  async updateStudent(id: string, request: UpdateStudentRequest) {
    return studentParsers.update(
      await http.patch<unknown>(STUDENT_ADMIN_ENDPOINTS.detail(id), request),
    );
  },
  async deactivate(id: string, reason: string) {
    return studentParsers.status(
      await http.post<unknown>(STUDENT_ADMIN_ENDPOINTS.deactivate(id), { reason }),
    );
  },
  async reactivate(id: string, reason: string) {
    return studentParsers.status(
      await http.post<unknown>(STUDENT_ADMIN_ENDPOINTS.reactivate(id), { reason }),
    );
  },
  async previewMerge(sourceId: string, targetId: string, signal?: AbortSignal) {
    return studentParsers.mergePreview(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.mergePreview, {
        signal,
        params: { sourceId, targetId },
      }),
    );
  },
  async merge(request: MergeRequest) {
    return studentParsers.merge(await http.post<unknown>(STUDENT_ADMIN_ENDPOINTS.merge, request));
  },
  async fetchChangeRequests(
    status: ChangeRequestStatus,
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ) {
    return studentParsers.changeRequests(
      await http.get<unknown>(STUDENT_ADMIN_ENDPOINTS.changeRequests, {
        signal,
        params: { status, page: String(page), pageSize: String(pageSize) },
      }),
    );
  },
  async decide(requestId: string, decision: 'APPROVED' | 'REJECTED', reason: string) {
    return studentParsers.decision(
      await http.post<unknown>(STUDENT_ADMIN_ENDPOINTS.decision(requestId), { decision, reason }),
    );
  },
};
