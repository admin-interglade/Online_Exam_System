import { http } from '@/services/api/api-client';
import { AUTH_ENDPOINTS, STUDENT_ENDPOINTS } from '@/services/endpoints';
import {
  type ChangePasswordRequest,
  type ChangePasswordResult,
  type ProfileChangeRequest,
  type StudentProfile,
  type SubmitProfileChangeRequest,
  type UpdateStudentProfileRequest,
} from '@/types/student-profile';

import { parseChangeRequestList, parseSubmittedChangeRequest } from './change-request-parser';
import { parseChangePasswordResult, parseStudentProfile } from './student-profile-parser';

export const STUDENT_PROFILE_QUERY_KEY = ['student', 'profile'] as const;
export const PROFILE_CHANGE_REQUESTS_QUERY_KEY = ['student', 'profile-change-requests'] as const;

/** Exactly the fields of the strict `SubmitProfileChangeRequest` schema that were filled in. */
function changeRequestBody(request: SubmitProfileChangeRequest): SubmitProfileChangeRequest {
  const note = request.note?.trim();
  return {
    ...(request.dateOfBirth ? { dateOfBirth: request.dateOfBirth } : {}),
    ...(request.grade !== undefined ? { grade: request.grade } : {}),
    ...(request.schoolId ? { schoolId: request.schoolId } : {}),
    ...(note ? { note } : {}),
  };
}

/**
 * Student profile (R8, R9) and password change (R5). The backend identifies the student from
 * the HttpOnly session cookie: no student id is sent. Errors are ApiError; a 401 triggers the
 * app's session-expiry flow.
 */
export const studentProfileService = {
  async fetchProfile(signal?: AbortSignal): Promise<StudentProfile> {
    const payload = await http.get<unknown>(STUDENT_ENDPOINTS.profile, { signal });
    return parseStudentProfile(payload);
  },

  /** Sends only the given editable fields; resolves with the backend's updated profile. */
  async updateProfile(request: UpdateStudentProfileRequest): Promise<StudentProfile> {
    const payload = await http.put<unknown>(STUDENT_ENDPOINTS.profile, request);
    return parseStudentProfile(payload);
  },

  /** Passwords are sent exactly as typed and never stored or logged. */
  async changePassword(request: ChangePasswordRequest): Promise<ChangePasswordResult> {
    const payload = await http.put<unknown>(AUTH_ENDPOINTS.changePassword, {
      currentPassword: request.currentPassword,
      newPassword: request.newPassword,
      confirmPassword: request.confirmPassword,
    });
    return parseChangePasswordResult(payload);
  },

  /** The student's own correction requests, newest first. */
  async fetchChangeRequests(signal?: AbortSignal): Promise<ProfileChangeRequest[]> {
    const payload = await http.get<unknown>(STUDENT_ENDPOINTS.profileChangeRequests, { signal });
    return parseChangeRequestList(payload);
  },

  /** Asks an administrator to correct the date of birth, grade and/or school. */
  async submitChangeRequest(request: SubmitProfileChangeRequest): Promise<ProfileChangeRequest> {
    const payload = await http.post<unknown>(
      STUDENT_ENDPOINTS.profileChangeRequests,
      changeRequestBody(request),
    );
    return parseSubmittedChangeRequest(payload);
  },
};
