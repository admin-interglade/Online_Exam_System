import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';

import {
  ATTENDANCE_STATUSES,
  type AttendanceMethod,
  type CertificateType,
  type WinnerType,
} from './level3-results.tables.js';

const uuid = z.uuid();
const reason = z.string().trim().min(3).max(500);
const optionalId = z.uuid().optional();

export const examQuerySchema = z.object({ examId: uuid });
export const examBodySchema = z.strictObject({ examId: uuid });

const METHODS = ['QR_SCAN', 'MANUAL'] as const satisfies readonly AttendanceMethod[];
const WINNERS = ['FIRST', 'SECOND', 'THIRD', 'RUNNER_UP'] as const satisfies readonly WinnerType[];
const CERTIFICATE_TYPES = [
  'WINNER',
  'QUALIFIED',
  'PARTICIPATION',
] as const satisfies readonly CertificateType[];
const RESULT_STATUSES = ['PENDING', 'DRAFT', 'FINALIZED', 'PUBLISHED', 'ABSENT'] as const;
const IMPORT_STATUSES = [
  'VALIDATION_COMPLETED',
  'VALIDATION_FAILED',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
] as const;
const RANKING_STATUSES = ['NOT_CALCULATED', 'CALCULATED', 'STALE'] as const;
const FINAL_RESULTS = ['QUALIFIED', 'NOT_QUALIFIED', 'ABSENT'] as const;

// --- attendance -------------------------------------------------------------------------------

export const attendanceScopeQuerySchema = z.object({
  examId: uuid,
  venueId: optionalId,
  slotId: optionalId,
});

export const attendanceSummarySchema = z
  .object({
    totalAllocated: z.number().int(),
    present: z.number().int(),
    absent: z.number().int(),
    pending: z.number().int(),
    attendancePercentage: z.number(),
    finalized: z.boolean(),
  })
  .meta({ id: 'Level3AttendanceSummary' });

export const attendanceListQuerySchema = paginationQuerySchema.extend({
  examId: uuid,
  venueId: optionalId,
  slotId: optionalId,
  search: z.string().trim().max(100).optional(),
  status: z.enum(ATTENDANCE_STATUSES).optional(),
});

export const attendanceRowSchema = z.object({
  allocationId: uuid,
  studentId: uuid,
  rollNumber: z.string(),
  studentName: z.string(),
  applicationNumber: z.string(),
  schoolName: z.string().nullable(),
  venueName: z.string(),
  examDate: z.string(),
  slotId: uuid,
  startTime: z.string(),
  endTime: z.string(),
  attendanceStatus: z.enum(ATTENDANCE_STATUSES),
  checkInTime: z.string().nullable(),
  method: z.enum(METHODS).nullable(),
  finalized: z.boolean(),
});

export const attendanceListSchema = z
  .object({ items: z.array(attendanceRowSchema), pagination: pageMetaSchema })
  .meta({ id: 'Level3AttendanceList' });

export const scanBodySchema = z
  .strictObject({ examId: uuid, slotId: uuid, qrToken: z.string().trim().min(10).max(600) })
  .meta({ id: 'Level3AttendanceScanRequest' });

export const scanResultSchema = z
  .object({
    studentId: uuid,
    studentName: z.string(),
    rollNumber: z.string(),
    schoolName: z.string().nullable(),
    attendanceStatus: z.enum(ATTENDANCE_STATUSES),
    checkInTime: z.string().nullable(),
    method: z.enum(METHODS),
  })
  .meta({ id: 'Level3AttendanceScanResult' });

export const manualBodySchema = z
  .strictObject({
    examId: uuid,
    allocationId: uuid,
    status: z.enum(['PRESENT', 'ABSENT']),
    reason,
  })
  .meta({ id: 'Level3ManualAttendanceRequest' });

export const finalizeAttendanceBodySchema = z
  .strictObject({ examId: uuid, venueId: optionalId, slotId: optionalId })
  .meta({ id: 'Level3FinalizeAttendanceRequest' });

export const finalizeAttendanceResultSchema = z.object({
  finalizedCount: z.number().int(),
  markedAbsent: z.number().int(),
});

// --- result configuration ---------------------------------------------------------------------

const instant = z.iso.datetime({ offset: true });

export const resultConfigSchema = z
  .object({
    examId: uuid,
    maximumMarks: z.number(),
    qualifyingPercentage: z.number(),
    resultEntryOpensAt: z.string().nullable(),
    resultEntryClosesAt: z.string().nullable(),
    tieBreaker: z.enum(['NONE', 'LEVEL2_SCORE', 'LEVEL2_RANK']),
    winnerCount: z.number().int(),
    runnerUpCount: z.number().int(),
    leaderboardVisibility: z.enum(['NONE', 'STUDENTS', 'PUBLIC']),
    allowPartialImport: z.boolean(),
    certificateTypes: z.enum(['QUALIFIED', 'WINNERS_ONLY', 'ALL_PARTICIPANTS']),
    pendingAttendancePolicy: z.enum(['MARK_ABSENT', 'BLOCK']),
  })
  .meta({ id: 'Level3ResultConfig' });

export const saveResultConfigBodySchema = z
  .strictObject({
    examId: uuid,
    maximumMarks: z.number().positive().max(100_000),
    qualifyingPercentage: z.number().min(0).max(100),
    resultEntryOpensAt: instant.nullable().optional(),
    resultEntryClosesAt: instant.nullable().optional(),
    tieBreaker: z.enum(['NONE', 'LEVEL2_SCORE', 'LEVEL2_RANK']),
    winnerCount: z.number().int().min(0).max(100),
    runnerUpCount: z.number().int().min(0).max(100).default(0),
    leaderboardVisibility: z.enum(['NONE', 'STUDENTS', 'PUBLIC']),
    allowPartialImport: z.boolean().default(false),
    certificateTypes: z.enum(['QUALIFIED', 'WINNERS_ONLY', 'ALL_PARTICIPANTS']),
    pendingAttendancePolicy: z.enum(['MARK_ABSENT', 'BLOCK']).default('MARK_ABSENT'),
  })
  .meta({ id: 'SaveLevel3ResultConfigRequest' });

// --- results ----------------------------------------------------------------------------------

export const resultListQuerySchema = paginationQuerySchema.extend({
  examId: uuid,
  venueId: optionalId,
  slotId: optionalId,
  schoolId: optionalId,
  search: z.string().trim().max(100).optional(),
  resultStatus: z.enum(RESULT_STATUSES).optional(),
});

export const resultRowSchema = z.object({
  studentId: uuid,
  rollNumber: z.string(),
  studentName: z.string(),
  schoolName: z.string().nullable(),
  attendanceStatus: z.enum(ATTENDANCE_STATUSES),
  maximumMarks: z.number(),
  score: z.number().nullable(),
  percentage: z.number().nullable(),
  resultStatus: z.enum(RESULT_STATUSES),
  resultId: uuid.nullable(),
  version: z.number().int().nullable(),
  remarks: z.string().nullable(),
});

export const resultListSchema = z
  .object({
    items: z.array(resultRowSchema),
    pagination: pageMetaSchema,
    summary: z.object({
      eligible: z.number().int(),
      entered: z.number().int(),
      pending: z.number().int(),
      finalized: z.number().int(),
      published: z.number().int(),
      rankingStatus: z.enum(RANKING_STATUSES),
    }),
  })
  .meta({ id: 'Level3ResultList' });

export const studentResultParamsSchema = z.object({ studentId: uuid });
export const resultParamsSchema = z.object({ resultId: uuid });

export const resultDetailSchema = z
  .object({
    studentId: uuid,
    rollNumber: z.string(),
    studentName: z.string(),
    attendanceStatus: z.enum(ATTENDANCE_STATUSES),
    maximumMarks: z.number(),
    score: z.number().nullable(),
    resultStatus: z.enum(RESULT_STATUSES),
    resultId: uuid.nullable(),
    version: z.number().int().nullable(),
    remarks: z.string().nullable(),
  })
  .meta({ id: 'Level3ResultDetail' });

export const saveResultBodySchema = z
  .strictObject({
    examId: uuid,
    studentId: uuid,
    score: z.number(),
    remarks: z.string().trim().max(500).optional(),
  })
  .meta({ id: 'SaveLevel3ResultRequest' });

export const savedResultSchema = z
  .object({
    studentId: uuid,
    score: z.number(),
    percentage: z.number(),
    resultStatus: z.enum(RESULT_STATUSES),
  })
  .meta({ id: 'Level3SavedResult' });

export const correctBodySchema = z
  .strictObject({ score: z.number(), reason })
  .meta({ id: 'CorrectLevel3ResultRequest' });

export const finalizeResultsResultSchema = z
  .object({ unchanged: z.boolean(), finalized: z.number().int() })
  .meta({ id: 'FinalizeLevel3ResultsResult' });

// --- import -----------------------------------------------------------------------------------

export const importParamsSchema = z.object({ importId: uuid });

export const importResultSchema = z
  .object({
    importId: uuid,
    status: z.enum(IMPORT_STATUSES),
    totalRows: z.number().int(),
    validRows: z.number().int(),
    invalidRows: z.number().int(),
    errors: z.array(
      z.object({
        row: z.number().int(),
        field: z.string(),
        value: z.string().nullable(),
        message: z.string(),
      }),
    ),
  })
  .meta({ id: 'Level3ResultImport' });

export const confirmImportBodySchema = z
  .strictObject({ allowPartial: z.boolean().default(false) })
  .meta({ id: 'ConfirmLevel3ResultImportRequest' });

export const confirmImportResultSchema = z
  .object({
    processed: z.number().int(),
    failed: z.number().int(),
    status: z.enum(IMPORT_STATUSES),
  })
  .meta({ id: 'ConfirmLevel3ResultImportResult' });

// --- ranking and publication ------------------------------------------------------------------

export const calculateResultSchema = z
  .object({
    rankingVersion: z.number().int(),
    ranked: z.number().int(),
    qualified: z.number().int(),
  })
  .meta({ id: 'CalculateLevel3RankingsResult' });

export const rankingListQuerySchema = paginationQuerySchema.extend({
  examId: uuid,
  search: z.string().trim().max(100).optional(),
  categoryId: optionalId,
  schoolId: optionalId,
});

export const rankingRowSchema = z.object({
  rank: z.number().int().nullable(),
  categoryRank: z.number().int().nullable(),
  schoolRank: z.number().int().nullable(),
  studentId: uuid,
  studentName: z.string(),
  rollNumber: z.string(),
  schoolName: z.string().nullable(),
  category: z.string().nullable(),
  score: z.number().nullable(),
  maximumMarks: z.number(),
  percentage: z.number().nullable(),
  result: z.enum(FINAL_RESULTS),
  winnerType: z.enum(WINNERS).nullable(),
});

export const rankingListSchema = z
  .object({
    items: z.array(rankingRowSchema),
    pagination: pageMetaSchema,
    summary: z.object({
      ranked: z.number().int(),
      qualified: z.number().int(),
      rankingVersion: z.number().int().nullable(),
      calculatedAt: z.string().nullable(),
      status: z.enum(RANKING_STATUSES),
    }),
  })
  .meta({ id: 'Level3RankingList' });

export const publishResultSchema = z
  .object({
    unchanged: z.boolean(),
    published: z.number().int(),
    certificates: z.number().int(),
  })
  .meta({ id: 'PublishLevel3ResultsResult' });

// --- certificates -----------------------------------------------------------------------------

export const certificateListQuerySchema = paginationQuerySchema.extend({ examId: uuid });

export const certificateListSchema = z
  .object({
    items: z.array(
      z.object({
        id: uuid,
        certificateNumber: z.string(),
        studentName: z.string(),
        rollNumber: z.string().nullable(),
        type: z.enum(CERTIFICATE_TYPES),
        status: z.enum(['ISSUED', 'REVOKED']),
        rank: z.number().int().nullable(),
        issueDate: z.string(),
      }),
    ),
    pagination: pageMetaSchema,
  })
  .meta({ id: 'Level3CertificateList' });

export const certificateNumberParamsSchema = z.object({
  certificateNumber: z
    .string()
    .trim()
    .min(5)
    .max(40)
    .regex(/^[A-Za-z0-9-]+$/, 'Invalid certificate number.'),
});

export const certificateVerificationSchema = z
  .object({
    valid: z.boolean(),
    status: z.enum(['VALID', 'REVOKED', 'NOT_FOUND']),
    certificateNumber: z.string().nullable(),
    studentName: z.string().nullable(),
    examName: z.string().nullable(),
    level: z.string().nullable(),
    achievement: z.string().nullable(),
    rank: z.number().int().nullable(),
    issueDate: z.string().nullable(),
  })
  .meta({ id: 'Level3CertificateVerification' });

// --- student and leaderboard ------------------------------------------------------------------

export const studentResultSchema = z
  .object({
    published: z.boolean(),
    message: z.string().optional(),
    examId: uuid.optional(),
    examName: z.string().optional(),
    rollNumber: z.string().optional(),
    score: z.number().nullable().optional(),
    maximumMarks: z.number().optional(),
    percentage: z.number().nullable().optional(),
    rank: z.number().int().nullable().optional(),
    categoryRank: z.number().int().nullable().optional(),
    result: z.enum(FINAL_RESULTS).optional(),
    winnerType: z.enum(WINNERS).nullable().optional(),
    certificateAvailable: z.boolean().optional(),
  })
  .meta({ id: 'Level3StudentResult' });

export const leaderboardQuerySchema = paginationQuerySchema.extend({ examId: uuid });

export const leaderboardSchema = z
  .object({
    items: z.array(
      z.object({
        rank: z.number().int(),
        studentName: z.string(),
        schoolName: z.string().nullable(),
        score: z.number().nullable(),
        category: z.string().nullable(),
        winnerType: z.enum(WINNERS).nullable(),
      }),
    ),
    pagination: pageMetaSchema,
  })
  .meta({ id: 'Level3Leaderboard' });

export type ScanBody = z.infer<typeof scanBodySchema>;
export type ManualBody = z.infer<typeof manualBodySchema>;
export type FinalizeAttendanceBody = z.infer<typeof finalizeAttendanceBodySchema>;
export type SaveResultConfigBody = z.infer<typeof saveResultConfigBodySchema>;
export type SaveResultBody = z.infer<typeof saveResultBodySchema>;
export type CorrectBody = z.infer<typeof correctBodySchema>;
export type AttendanceListQuery = z.infer<typeof attendanceListQuerySchema>;
export type ResultListQuery = z.infer<typeof resultListQuerySchema>;
export type RankingListQuery = z.infer<typeof rankingListQuerySchema>;
export type CertificateListQuery = z.infer<typeof certificateListQuerySchema>;
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;
