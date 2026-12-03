import { http } from '@/services/api/api-client';
import { AUTH_ENDPOINTS, STUDENT_ENDPOINTS } from '@/services/endpoints';
import {
  type ChangePasswordRequest,
  type ChangePasswordResult,
  type StudentProfile,
  type UpdateStudentProfileRequest,
} from '@/types/student-profile';

import { parseChangePasswordResult, parseStudentProfile } from './student-profile-parser';

export const STUDENT_PROFILE_QUERY_KEY = ['student', 'profile'] as const;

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
};
