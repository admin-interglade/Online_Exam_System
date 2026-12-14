/**
 * Level 3 attendance, results, ranking and certificates (oes-backend docs/level3-results-api.md).
 * Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 */
const admin = '/admin/exams/level-3';
const student = '/student/exams/level-3';
const enc = encodeURIComponent;

export const LEVEL_3_RESULTS_ADMIN_ENDPOINTS = {
  attendanceSummary: `${admin}/attendance/summary`,
  attendanceStudents: `${admin}/attendance/students`,
  attendanceScan: `${admin}/attendance/scan`,
  attendanceManual: `${admin}/attendance/manual`,
  attendanceFinalize: `${admin}/attendance/finalize`,
  resultConfig: `${admin}/results/config`,
  results: `${admin}/results`,
  correct: (resultId: string) => `${admin}/results/${enc(resultId)}/correct`,
  importTemplate: `${admin}/results/import-template`,
  importUpload: `${admin}/results/import`,
  importStatus: (importId: string) => `${admin}/results/import/${enc(importId)}`,
  importErrors: (importId: string) => `${admin}/results/import/${enc(importId)}/errors`,
  importConfirm: (importId: string) => `${admin}/results/import/${enc(importId)}/confirm`,
  finalizeResults: `${admin}/results/finalize`,
  calculateRankings: `${admin}/rankings/calculate`,
  rankings: `${admin}/rankings`,
  publishResults: `${admin}/results/publish`,
  certificates: `${admin}/certificates`,
} as const;

export const LEVEL_3_RESULTS_STUDENT_ENDPOINTS = {
  result: `${student}/result`,
  certificate: `${student}/certificate`,
  leaderboard: `${student}/leaderboard`,
} as const;

export const LEVEL_3_RESULTS_PUBLIC_ENDPOINTS = {
  verifyCertificate: (certificateNumber: string) =>
    `/certificates/verify/${enc(certificateNumber)}`,
} as const;
