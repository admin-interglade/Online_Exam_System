import { http } from '@/services/api/api-client';
import { STUDENT_ENDPOINTS } from '@/services/endpoints';
import { type StudentDashboard } from '@/types/student-dashboard';

import { parseStudentDashboard } from './student-dashboard-parser';

export const STUDENT_DASHBOARD_QUERY_KEY = ['student', 'dashboard'] as const;

/**
 * R18. One request for the whole dashboard (no per-widget calls). No student id is sent: the
 * backend identifies the student from the HttpOnly session cookie. A 401 is handled by the
 * global session-expiry flow.
 */
export const studentDashboardService = {
  async fetchDashboard(signal?: AbortSignal): Promise<StudentDashboard> {
    const payload = await http.get<unknown>(STUDENT_ENDPOINTS.dashboard, { signal });
    return parseStudentDashboard(payload);
  },
};
