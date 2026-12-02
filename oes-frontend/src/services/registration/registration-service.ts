import { http } from '@/services/api/api-client';
import { REGISTRATION_ENDPOINTS } from '@/services/endpoints';
import {
  type RegisterStudentRequest,
  type RegistrationOptions,
  type RegistrationResult,
} from '@/types/registration';

import { parseRegistrationOptions, parseRegistrationResult } from './registration-parsers';

export const REGISTRATION_QUERY_KEYS = {
  all: ['registration'] as const,
  options: () => [...REGISTRATION_QUERY_KEYS.all, 'options'] as const,
};

/**
 * Student self-registration (OES-33). Public endpoints: a visitor has no session, so a 401
 * here must not be treated as an expired session (`skipAuthHandling`).
 */
export const registrationService = {
  async fetchOptions(signal?: AbortSignal): Promise<RegistrationOptions> {
    const payload = await http.get<unknown>(REGISTRATION_ENDPOINTS.options, {
      signal,
      skipAuthHandling: true,
    });
    return parseRegistrationOptions(payload);
  },

  /** Throws ApiError on failure; `fieldErrors` names any rejected field (e.g. a duplicate email). */
  async register(request: RegisterStudentRequest): Promise<RegistrationResult> {
    const payload = await http.post<unknown>(
      REGISTRATION_ENDPOINTS.register,
      {
        name: request.name,
        dateOfBirth: request.dateOfBirth,
        age: request.age,
        grade: request.grade,
        gender: request.gender,
        ...(request.schoolId
          ? { schoolId: request.schoolId }
          : { schoolNameOther: request.schoolNameOther }),
        parentGuardianName: request.parentGuardianName,
        email: request.email,
        mobile: request.mobile,
        address: request.address,
        password: request.password,
      },
      { skipAuthHandling: true },
    );
    return parseRegistrationResult(payload);
  },
};
